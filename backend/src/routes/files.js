const express = require('express');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const multer = require('multer');
const archiver = require('archiver');
const unzipper = require('unzipper');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const db = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const A = require('../services/access');
const { absPath, safeName, uniqueName } = require('../utils/fsSafe');
const { MAX_FILE_MB } = require('../config');
const { getUserStorageLimitBytes, getUserUsedStorageBytes } = require('../services/settings');
const { audit } = require('../services/audit');
const {
  createEncryptedStorage,
  decryptFileToTemp,
  encryptFileToPath,
  encryptChunkPathsToFile,
  streamDecryptedFile,
  getEncryptionKey,
} = require('../services/fileEncryption');

const router = express.Router();
router.use(auth);
const MAX_UPLOAD_FILES = 1000;
const MAX_ARCHIVE_ENTRIES = 10000;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

// Check write access BEFORE multer touches the disk
function prepareUpload(req, res, next) {
  const folder = A.getFolder(Number(req.query.folderId));
  if (!folder) return res.status(400).json({ error: 'folderId is required' });
  if (!A.canWrite(req.user, folder)) return res.status(403).json({ error: 'Read & write access required' });
  const encryptionKey = getEncryptionKey();
  if (!encryptionKey) {
    return res.status(503).json({
      error: 'Encrypted uploads are unavailable. Configure FILE_ENCRYPTION_KEY as 64 hexadecimal characters.',
    });
  }
  req.fileEncryptionKey = encryptionKey;
  req.targetFolder = folder;
  req.targetDir = absPath(folder.disk_path);
  fs.mkdirSync(req.targetDir, { recursive: true });
  next();
}

const upload = multer({
  storage: createEncryptedStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: MAX_UPLOAD_FILES },
  highWaterMark: 8 * 1024 * 1024,
  fileHwm: 8 * 1024 * 1024,
});

const CHUNK_SIZE_BYTES = 32 * 1024 * 1024;
const activeChunkUploads = new Map();

router.post('/upload/chunk/init', (req, res, next) => {
  try {
    const folderId = Number(req.body?.folderId);
    const relativePath = typeof req.body?.relativePath === 'string' ? req.body.relativePath : '';
    const size = Number(req.body?.size);
    const mime = typeof req.body?.mime === 'string' ? req.body.mime : 'application/octet-stream';
    const conflictAction = ['replace', 'keep', 'skip'].includes(req.body?.conflictAction)
      ? req.body.conflictAction
      : 'keep';

    const rootFolder = A.getFolder(folderId);
    if (!rootFolder || !A.canWrite(req.user, rootFolder)) {
      return res.status(403).json({ error: 'Read & write access required' });
    }
    const encryptionKey = getEncryptionKey();
    if (!encryptionKey) {
      return res.status(503).json({
        error: 'Encrypted uploads are unavailable. Configure FILE_ENCRYPTION_KEY as 64 hexadecimal characters.',
      });
    }
    if (!relativePath || !Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_BYTES) {
      return res.status(400).json({ error: 'Invalid upload metadata or file exceeds maximum allowed size' });
    }

    const parts = relativePathParts(relativePath);
    const originalName = parts.pop();
    let replacedFreedBytes = 0;
    if (conflictAction === 'replace') {
      const existingFolder = findExistingFolderPath(rootFolder, parts);
      if (existingFolder) {
        const existing = db.prepare('SELECT size, uploaded_by FROM files WHERE folder_id = ? AND original_name = ?')
          .get(existingFolder.id, originalName);
        if (existing && existing.uploaded_by === req.user.id) {
          replacedFreedBytes = Number(existing.size || 0);
        }
      }
    }

    const currentBytes = getUserUsedStorageBytes(req.user.id);
    const storageLimitBytes = getUserStorageLimitBytes(req.user.id);
    if (currentBytes - replacedFreedBytes + size > storageLimitBytes) {
      return res.status(413).json({
        error: 'Upload exceeds your storage limit',
        usedBytes: currentBytes,
        limitBytes: storageLimitBytes,
      });
    }

    const uploadId = crypto.randomBytes(16).toString('hex');
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fileshare-chunks-'));
    const totalChunks = Math.max(1, Math.ceil(size / CHUNK_SIZE_BYTES));

    activeChunkUploads.set(uploadId, {
      userId: req.user.id,
      folderId: rootFolder.id,
      relativePath,
      size,
      mime,
      conflictAction,
      tempDir,
      totalChunks,
      received: new Set(),
      createdAt: Date.now(),
    });

    res.json({ uploadId, chunkSize: CHUNK_SIZE_BYTES, totalChunks });
  } catch (error) {
    next(error);
  }
});

router.post(
  '/upload/chunk/:uploadId/:index',
  express.raw({ type: 'application/octet-stream', limit: '64mb' }),
  async (req, res, next) => {
    try {
      const { uploadId } = req.params;
      const index = Number(req.params.index);
      const session = activeChunkUploads.get(uploadId);
      if (!session || session.userId !== req.user.id) {
        return res.status(404).json({ error: 'Upload session not found' });
      }
      if (!Number.isInteger(index) || index < 0 || index >= session.totalChunks) {
        return res.status(400).json({ error: 'Invalid chunk index' });
      }
      if (!Buffer.isBuffer(req.body)) {
        return res.status(400).json({ error: 'Binary chunk payload required' });
      }
      const chunkPath = path.join(session.tempDir, `chunk-${index}`);
      await fs.promises.writeFile(chunkPath, req.body);
      session.received.add(index);
      res.json({ ok: true, index });
    } catch (error) {
      next(error);
    }
  }
);

router.post('/upload/chunk/:uploadId/complete', async (req, res, next) => {
  const { uploadId } = req.params;
  const session = activeChunkUploads.get(uploadId);
  if (!session || session.userId !== req.user.id) {
    return res.status(404).json({ error: 'Upload session not found' });
  }

  let stagedEncryptedPath;
  try {
    if (session.received.size !== session.totalChunks) {
      return res.status(400).json({ error: 'Not all chunks have been uploaded' });
    }
    const rootFolder = A.getFolder(session.folderId);
    if (!rootFolder || !A.canWrite(req.user, rootFolder)) {
      return res.status(403).json({ error: 'Read & write access required' });
    }
    const encryptionKey = getEncryptionKey();
    if (!encryptionKey) {
      return res.status(503).json({ error: 'File encryption key unavailable' });
    }

    const chunkPaths = [];
    for (let i = 0; i < session.totalChunks; i += 1) {
      chunkPaths.push(path.join(session.tempDir, `chunk-${i}`));
    }

    const stagedDir = absPath(rootFolder.disk_path);
    fs.mkdirSync(stagedDir, { recursive: true });
    stagedEncryptedPath = path.join(stagedDir, `.staging-${uploadId}.encrypted`);
    const actualSize = await encryptChunkPathsToFile(chunkPaths, stagedEncryptedPath, encryptionKey);

    const conflictActions = { [session.relativePath]: session.conflictAction };
    const saved = storeStagedFiles(req.user, rootFolder, [{
      path: stagedEncryptedPath,
      size: actualSize,
      mime: session.mime,
      relativePath: session.relativePath,
    }], [], conflictActions);

    activeChunkUploads.delete(uploadId);
    await fs.promises.rm(session.tempDir, { recursive: true, force: true });
    res.status(201).json({ uploaded: saved });
  } catch (error) {
    activeChunkUploads.delete(uploadId);
    if (stagedEncryptedPath) await fs.promises.rm(stagedEncryptedPath, { force: true });
    await fs.promises.rm(session.tempDir, { recursive: true, force: true });
    next(error);
  }
});

router.delete('/upload/chunk/:uploadId', async (req, res) => {
  const { uploadId } = req.params;
  const session = activeChunkUploads.get(uploadId);
  if (session && session.userId === req.user.id) {
    activeChunkUploads.delete(uploadId);
    await fs.promises.rm(session.tempDir, { recursive: true, force: true });
  }
  res.json({ ok: true });
});

function relativePathParts(value) {
  const normalized = String(value || '').replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || /^[a-z]:/i.test(normalized)) {
    throw httpError(400, 'Invalid upload path');
  }
  const parts = normalized.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw httpError(400, 'Invalid upload path');
  }
  return parts.map((part) => safeName(part));
}

function ensureFolderPath(parentFolder, directoryParts, user, createdPaths) {
  let folder = parentFolder;
  for (const name of directoryParts) {
    const diskPath = path.posix.join(folder.disk_path, name);
    let child = db.prepare('SELECT * FROM folders WHERE disk_path = ?').get(diskPath);
    if (child) {
      if (!A.canWrite(user, child)) {
        throw httpError(403, 'Read & write access is required for an existing upload folder');
      }
    } else {
      if (fs.existsSync(absPath(diskPath))) {
        throw httpError(409, 'A folder with this upload path already exists on disk');
      }
      fs.mkdirSync(absPath(diskPath));
      const result = db.prepare(`INSERT INTO folders (name, parent_id, team_id, disk_path, created_by)
                                 VALUES (?,?,?,?,?)`)
        .run(name, folder.id, folder.team_id, diskPath, user.id);
      child = db.prepare('SELECT * FROM folders WHERE id = ?').get(result.lastInsertRowid);
      createdPaths.push(absPath(diskPath));
    }
    folder = child;
  }
  return folder;
}

function findExistingFolderPath(rootFolder, parts) {
  let folder = rootFolder;
  for (const rawPart of parts) {
    const name = safeName(rawPart);
    const diskPath = path.posix.join(folder.disk_path, name);
    const child = db.prepare('SELECT * FROM folders WHERE disk_path = ?').get(diskPath);
    if (!child) return null;
    folder = child;
  }
  return folder;
}

function storeStagedFiles(user, rootFolder, entries, directories = [], conflictActions = {}) {
  const createdPaths = [];
  const movedFiles = [];
  const replacedBackups = [];
  const stored = [];
  const transaction = db.transaction(() => {
    for (const directory of directories) {
      ensureFolderPath(rootFolder, relativePathParts(directory), user, createdPaths);
    }

    for (const entry of entries) {
      const action = conflictActions[entry.relativePath] || 'keep';
      if (action === 'skip') {
        fs.rmSync(entry.path, { force: true });
        continue;
      }

      const parts = relativePathParts(entry.relativePath);
      const originalName = parts.pop();
      const folder = ensureFolderPath(rootFolder, parts, user, createdPaths);
      const targetDir = absPath(folder.disk_path);

      if (action === 'replace') {
        const existing = db.prepare('SELECT * FROM files WHERE folder_id = ? AND original_name = ?')
          .get(folder.id, originalName);
        if (existing) {
          if (!A.canWriteFile(user, existing)) {
            throw httpError(403, `Read & write access is required to replace "${originalName}"`);
          }
          const existingPath = path.join(targetDir, existing.stored_name);
          const backupPath = `${existingPath}.replace-bak-${Date.now()}`;
          if (fs.existsSync(existingPath)) {
            fs.renameSync(existingPath, backupPath);
            replacedBackups.push({ backupPath, originalPath: existingPath });
          }
          if (entry.path !== existingPath) {
            fs.renameSync(entry.path, existingPath);
            movedFiles.push({ sourcePath: entry.path, targetPath: existingPath });
          }
          db.prepare(`UPDATE files
                      SET size = ?, mime = ?, uploaded_by = ?, encrypted = 1, last_used_at = CURRENT_TIMESTAMP
                      WHERE id = ?`)
            .run(entry.size, entry.mime, user.id, existing.id);
          audit(user.id, 'file.replace', path.posix.join(folder.disk_path, existing.original_name));
          stored.push(existing.original_name);
          continue;
        }
      }

      const reservedNames = new Set();
      let storedName = uniqueName(targetDir, originalName, reservedNames);
      while (db.prepare('SELECT 1 FROM files WHERE folder_id = ? AND original_name = ?')
        .get(folder.id, storedName)) {
        reservedNames.add(storedName);
        storedName = uniqueName(targetDir, originalName, reservedNames);
      }
      const targetPath = path.join(targetDir, storedName);
      if (entry.path !== targetPath) {
        fs.renameSync(entry.path, targetPath);
        movedFiles.push({ sourcePath: entry.path, targetPath });
      }
      db.prepare(`INSERT INTO files (folder_id, original_name, stored_name, size, mime, uploaded_by, encrypted)
                  VALUES (?,?,?,?,?,?,1)`)
        .run(folder.id, storedName, storedName, entry.size, entry.mime, user.id);
      audit(user.id, 'file.upload', path.posix.join(folder.disk_path, storedName));
      stored.push(storedName);
    }
  });

  try {
    transaction();
    for (const backup of replacedBackups) {
      fs.rmSync(backup.backupPath, { force: true });
    }
  } catch (error) {
    for (const moved of movedFiles.reverse()) {
      if (fs.existsSync(moved.targetPath)) fs.renameSync(moved.targetPath, moved.sourcePath);
    }
    for (const backup of replacedBackups.reverse()) {
      if (fs.existsSync(backup.backupPath)) fs.renameSync(backup.backupPath, backup.originalPath);
    }
    for (const createdPath of createdPaths.reverse()) {
      fs.rmSync(createdPath, { recursive: true, force: true });
    }
    throw error;
  }
  return stored;
}

router.post('/upload/check', (req, res, next) => {
  try {
    const folderId = Number(req.body?.folderId);
    const paths = Array.isArray(req.body?.paths) ? req.body.paths : [];
    const rootFolder = A.getFolder(folderId);
    if (!rootFolder || !A.canWrite(req.user, rootFolder)) {
      return res.status(403).json({ error: 'Read & write access required' });
    }

    const conflicts = [];
    for (const rawPath of paths) {
      if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
      const parts = relativePathParts(rawPath);
      const originalName = parts.pop();
      const targetFolder = findExistingFolderPath(rootFolder, parts);
      if (!targetFolder) continue;
      const existing = db.prepare('SELECT id, original_name, size FROM files WHERE folder_id = ? AND original_name = ?')
        .get(targetFolder.id, originalName);
      if (existing) {
        conflicts.push({
          path: rawPath,
          name: existing.original_name,
          existingId: existing.id,
          existingSize: existing.size,
        });
      }
    }
    res.json({ conflicts });
  } catch (error) {
    next(error);
  }
});

router.post('/upload', prepareUpload, upload.array('files', MAX_UPLOAD_FILES), (req, res, next) => {
  if (!req.files?.length) return res.status(400).json({ error: 'At least one file is required' });

  let conflictActions = {};
  if (req.body.conflicts) {
    try {
      const parsed = JSON.parse(req.body.conflicts);
      if (parsed && typeof parsed === 'object') conflictActions = parsed;
    } catch {
      req.files.forEach((file) => fs.rmSync(file.path, { force: true }));
      return res.status(400).json({ error: 'Invalid conflict resolution metadata' });
    }
  }

  try {
    const requestedPaths = req.body.paths === undefined
      ? req.files.map((file) => file.originalname)
      : Array.isArray(req.body.paths) ? req.body.paths : [req.body.paths];
    if (requestedPaths.length !== req.files.length) {
      throw httpError(400, 'Upload path metadata does not match the uploaded files');
    }

    const activeEntries = [];
    let replacedFreedBytes = 0;
    for (let index = 0; index < req.files.length; index += 1) {
      const file = req.files[index];
      const relativePath = requestedPaths[index];
      const action = conflictActions[relativePath] || 'keep';
      if (action === 'skip') {
        fs.rmSync(file.path, { force: true });
        continue;
      }
      if (action === 'replace') {
        const parts = relativePathParts(relativePath);
        const originalName = parts.pop();
        const existingFolder = findExistingFolderPath(req.targetFolder, parts);
        if (existingFolder) {
          const existing = db.prepare('SELECT size, uploaded_by FROM files WHERE folder_id = ? AND original_name = ?')
            .get(existingFolder.id, originalName);
          if (existing && existing.uploaded_by === req.user.id) {
            replacedFreedBytes += Number(existing.size || 0);
          }
        }
      }
      activeEntries.push({
        path: file.path,
        size: file.size,
        mime: file.mimetype,
        relativePath,
      });
    }

    if (!activeEntries.length) {
      return res.status(200).json({ uploaded: [], skipped: req.files.length });
    }

    const incomingBytes = activeEntries.reduce((total, file) => total + file.size, 0);
    const currentBytes = getUserUsedStorageBytes(req.user.id);
    const storageLimitBytes = getUserStorageLimitBytes(req.user.id);
    if (currentBytes - replacedFreedBytes + incomingBytes > storageLimitBytes) {
      activeEntries.forEach((file) => fs.rmSync(file.path, { force: true }));
      return res.status(413).json({
        error: 'Upload exceeds your storage limit',
        usedBytes: currentBytes,
        limitBytes: storageLimitBytes,
      });
    }

    const saved = storeStagedFiles(req.user, req.targetFolder, activeEntries, [], conflictActions);
    res.status(201).json({ uploaded: saved });
  } catch (error) {
    req.files.forEach((file) => fs.rmSync(file.path, { force: true }));
    next(error);
  }
});

function uniqueArchiveName(name, reserved) {
  const extension = path.posix.extname(name);
  const stem = path.posix.basename(name, extension);
  let candidate = name;
  let index = 1;
  while (reserved.has(candidate.toLowerCase())) {
    candidate = `${stem} (${index++})${extension}`;
  }
  reserved.add(candidate.toLowerCase());
  return candidate;
}

function writeZip(entries, outputPath) {
  return new Promise((resolve, reject) => {
    const archive = archiver('zip', { zlib: { level: 6 } });
    const output = fs.createWriteStream(outputPath, { flags: 'wx', mode: 0o600 });
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      archive.destroy();
      output.destroy();
      reject(error);
    };
    output.once('close', () => {
      if (settled) return;
      settled = true;
      resolve();
    });
    output.once('error', fail);
    archive.once('error', fail);
    archive.once('warning', fail);
    archive.pipe(output);
    entries.forEach((entry) => {
      if (entry.directory) {
        archive.append('', { name: entry.name.endsWith('/') ? entry.name : `${entry.name}/` });
      } else {
        archive.file(entry.path, { name: entry.name });
      }
    });
    archive.finalize().catch(fail);
  });
}

async function prepareReadableFiles(files) {
  const key = getEncryptionKey();
  if (files.some((file) => file.encrypted) && !key) {
    throw new Error('File encryption key is unavailable; encrypted files cannot be archived.');
  }
  const reservedNames = new Set();
  const entries = [];
  const cleanups = [];
  try {
    for (const file of files) {
      const folder = A.getFolder(file.folder_id);
      const fullPath = absPath(path.posix.join(folder.disk_path, file.stored_name));
      if (!fs.existsSync(fullPath)) throw new Error(`File missing on disk: ${file.original_name}`);
      let clearPath = fullPath;
      if (file.encrypted) {
        const decrypted = await decryptFileToTemp(fullPath, key);
        clearPath = decrypted.path;
        cleanups.push(decrypted.cleanup);
      }
      entries.push({
        path: clearPath,
        name: uniqueArchiveName(file.archiveName || safeName(file.original_name), reservedNames),
      });
    }
  } catch (error) {
    await Promise.all(cleanups.map((cleanup) => cleanup()));
    throw error;
  }
  return {
    entries,
    cleanup: () => Promise.all(cleanups.map((cleanup) => cleanup())),
  };
}

function getFilesByIds(fileIds) {
  if (!Array.isArray(fileIds) || !fileIds.length || fileIds.length > MAX_UPLOAD_FILES) {
    return { error: 'Select between 1 and 1000 files' };
  }
  const ids = [...new Set(fileIds.map(Number))];
  if (ids.length !== fileIds.length || ids.some((id) => !Number.isSafeInteger(id) || id < 1)) {
    return { error: 'Invalid file selection' };
  }
  const files = db.prepare(`SELECT * FROM files WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  if (files.length !== ids.length) return { error: 'One or more selected files were not found', status: 404 };
  return { files };
}

function getCompressionSelection(user, items) {
  if (!Array.isArray(items) || !items.length || items.length > MAX_UPLOAD_FILES) {
    return { error: 'Select between 1 and 1000 files or folders' };
  }
  const seen = new Set();
  const files = [];
  const directories = [];
  for (const item of items) {
    const type = item?.type;
    const id = Number(item?.id);
    const key = `${type}:${id}`;
    if (!['file', 'folder'].includes(type) || !Number.isSafeInteger(id) || id < 1 || seen.has(key)) {
      return { error: 'Invalid compression selection' };
    }
    seen.add(key);

    if (type === 'file') {
      const file = db.prepare('SELECT * FROM files WHERE id = ?').get(id);
      if (!file) return { error: 'One or more selected files were not found', status: 404 };
      if (!A.canReadFile(user, file)) return { error: 'No access to one or more selected items', status: 403 };
      files.push({ ...file, archiveName: safeName(file.original_name) });
      continue;
    }

    const root = A.getFolder(id);
    if (!root) return { error: 'One or more selected folders were not found', status: 404 };
    if (!A.canRead(user, root)) return { error: 'No access to one or more selected items', status: 403 };
    const queue = [{ folder: root, relativePath: safeName(root.name) }];
    while (queue.length) {
      const current = queue.shift();
      directories.push({ directory: true, name: current.relativePath });
      const children = db.prepare('SELECT * FROM folders WHERE parent_id = ? ORDER BY name')
        .all(current.folder.id);
      for (const child of children) {
        if (A.canRead(user, child)) {
          queue.push({
            folder: child,
            relativePath: path.posix.join(current.relativePath, safeName(child.name)),
          });
        }
      }
      const folderFiles = db.prepare('SELECT * FROM files WHERE folder_id = ? ORDER BY original_name')
        .all(current.folder.id);
      for (const file of folderFiles) {
        if (!A.canReadFile(user, file)) continue;
        files.push({
          ...file,
          archiveName: path.posix.join(current.relativePath, safeName(file.original_name)),
        });
      }
    }
  }
  return { files, directories };
}

router.post('/download-zip', async (req, res, next) => {
  const result = getFilesByIds(req.body?.fileIds);
  if (result.error) return res.status(result.status || 400).json({ error: result.error });
  if (result.files.length < 2) {
    return res.status(400).json({ error: 'Select at least two files to download as a ZIP' });
  }
  if (result.files.some((file) => !A.canReadFile(req.user, file))) {
    return res.status(403).json({ error: 'No access to one or more selected files' });
  }

  let tempDir;
  let archiveFiles;
  try {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fileshare-zip-'));
    archiveFiles = await prepareReadableFiles(result.files);
    const zipPath = path.join(tempDir, 'files.zip');
    await writeZip(archiveFiles.entries, zipPath);
    result.files.forEach((file) => audit(req.user.id, 'file.download', file.original_name));
    res.download(zipPath, 'files.zip', (error) => {
      Promise.all([
        archiveFiles.cleanup(),
        fs.promises.rm(tempDir, { recursive: true, force: true }),
      ])
        .catch((cleanupError) => console.error('Failed to remove ZIP download temporary files:', cleanupError));
      if (error) {
        if (!res.headersSent) res.status(500).json({ error: 'Unable to send ZIP download' });
        return;
      }
      const markFileUsed = db.prepare('UPDATE files SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?');
      result.files.forEach((file) => markFileUsed.run(file.id));
    });
  } catch (error) {
    if (archiveFiles) await archiveFiles.cleanup();
    if (tempDir) await fs.promises.rm(tempDir, { recursive: true, force: true });
    next(error);
  }
});

router.post('/compress', async (req, res, next) => {
  const selection = getCompressionSelection(req.user, req.body?.items);
  const result = selection.error ? selection : { files: selection.files };
  if (result.error) return res.status(result.status || 400).json({ error: result.error });

  const targetFolder = A.getFolder(Number(req.body?.folderId));
  if (!targetFolder || !A.canWrite(req.user, targetFolder)) {
    return res.status(403).json({ error: 'Write access is required in the destination folder' });
  }

  const encryptionKey = getEncryptionKey();
  if (!encryptionKey) {
    return res.status(503).json({ error: 'Encrypted archive creation is unavailable. Configure FILE_ENCRYPTION_KEY.' });
  }

  let tempDir;
  let encryptedPath;
  let archiveFiles;
  try {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fileshare-compress-'));
    archiveFiles = await prepareReadableFiles(result.files);
    archiveFiles.entries.push(...selection.directories);
    const zipPath = path.join(tempDir, 'compressed.zip');
    await writeZip(archiveFiles.entries, zipPath);
    const zipSize = (await fs.promises.stat(zipPath)).size;
    const currentBytes = getUserUsedStorageBytes(req.user.id);
    const storageLimitBytes = getUserStorageLimitBytes(req.user.id);
    if (currentBytes + zipSize > storageLimitBytes) {
      return res.status(413).json({
        error: 'Compressed archive exceeds your storage limit',
        usedBytes: currentBytes,
        limitBytes: storageLimitBytes,
      });
    }

    let originalName = safeName(req.body?.name || 'compressed-files.zip');
    if (!/\.zip$/i.test(originalName)) originalName += '.zip';
    const outputDir = absPath(targetFolder.disk_path);
    const reservedNames = new Set();
    let storedName = uniqueName(outputDir, originalName, reservedNames);
    while (db.prepare('SELECT 1 FROM files WHERE folder_id = ? AND original_name = ?')
      .get(targetFolder.id, storedName)) {
      reservedNames.add(storedName);
      storedName = uniqueName(outputDir, originalName, reservedNames);
    }
    encryptedPath = path.join(outputDir, storedName);
    await encryptFileToPath(zipPath, encryptedPath, encryptionKey);
    const inserted = db.prepare(`INSERT INTO files
      (folder_id, original_name, stored_name, size, mime, uploaded_by, encrypted)
      VALUES (?,?,?,?,?,?,1)`)
      .run(targetFolder.id, storedName, storedName, zipSize, 'application/zip', req.user.id);
    audit(req.user.id, 'file.compress', `${req.body.items.length} selected items -> ${storedName}`);
    res.status(201).json({
      file: { id: inserted.lastInsertRowid, original_name: storedName, size: zipSize, mime: 'application/zip' },
    });
  } catch (error) {
    if (encryptedPath) await fs.promises.rm(encryptedPath, { force: true });
    next(error);
  } finally {
    if (archiveFiles) {
      await archiveFiles.cleanup()
        .catch((error) => console.error('Failed to remove decrypted archive inputs:', error));
    }
    if (tempDir) {
      await fs.promises.rm(tempDir, { recursive: true, force: true })
        .catch((error) => console.error('Failed to remove archive temporary files:', error));
    }
  }
});

async function extractZipToTemp(zipPath, destination, maxExpandedBytes) {
  const parser = fs.createReadStream(zipPath).pipe(unzipper.Parse({ forceStream: true }));
  const files = [];
  const directories = new Set();
  let totalBytes = 0;
  let entryCount = 0;

  try {
    for await (const entry of parser) {
      entryCount += 1;
      if (entryCount > MAX_ARCHIVE_ENTRIES) {
        entry.autodrain();
        throw httpError(413, `ZIP archive contains more than ${MAX_ARCHIVE_ENTRIES} entries`);
      }

      const isDirectory = entry.type === 'Directory';
      const rawPath = String(entry.path || '').replace(/\\/g, '/');
      const pathParts = rawPath.split('/');
      if (isDirectory && pathParts[pathParts.length - 1] === '') pathParts.pop();
      if (!rawPath || rawPath.startsWith('/') || /^[a-z]:/i.test(rawPath) ||
        pathParts.some((part) => !part || part === '.' || part === '..')) {
        entry.autodrain();
        throw httpError(400, 'ZIP archive contains an unsafe path');
      }

      const relativePath = pathParts.map((part) => safeName(part)).join('/');
      const resolvedPath = path.resolve(destination, ...relativePath.split('/'));
      if (!resolvedPath.startsWith(`${destination}${path.sep}`)) {
        entry.autodrain();
        throw httpError(400, 'ZIP archive contains an unsafe path');
      }

      if (isDirectory) {
        await fs.promises.mkdir(resolvedPath, { recursive: true });
        directories.add(relativePath);
        entry.autodrain();
        continue;
      }
      if (entry.type !== 'File') {
        entry.autodrain();
        throw httpError(400, 'ZIP archive contains an unsupported entry type');
      }

      await fs.promises.mkdir(path.dirname(resolvedPath), { recursive: true });
      let fileBytes = 0;
      const limit = new Transform({
        transform(chunk, encoding, callback) {
          fileBytes += chunk.length;
          totalBytes += chunk.length;
          if (fileBytes > MAX_FILE_BYTES || totalBytes > maxExpandedBytes) {
            callback(httpError(413, 'ZIP archive expands beyond the available file or storage limit'));
            return;
          }
          callback(null, chunk);
        },
      });
      await pipeline(entry, limit, fs.createWriteStream(resolvedPath, { flags: 'wx', mode: 0o600 }));
      files.push({ path: resolvedPath, relativePath, size: fileBytes, mime: 'application/octet-stream' });
    }
  } catch (error) {
    if (!error.status) error.status = 400;
    throw error;
  }
  return { files, directories: [...directories], totalBytes };
}

function uniqueFolderName(parentFolder, requestedName) {
  const baseName = safeName(requestedName) || 'extracted';
  const extension = path.posix.extname(baseName);
  const stem = path.posix.basename(baseName, extension);
  let name = baseName;
  let index = 1;
  while (db.prepare('SELECT 1 FROM folders WHERE disk_path = ?')
    .get(path.posix.join(parentFolder.disk_path, name)) ||
    fs.existsSync(absPath(path.posix.join(parentFolder.disk_path, name)))) {
    name = `${stem} (${index++})${extension}`;
  }
  return name;
}

router.post('/:id/extract', async (req, res, next) => {
  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(Number(req.params.id));
  if (!file) return res.status(404).json({ error: 'File not found' });
  const parentFolder = A.getFolder(file.folder_id);
  if (!parentFolder || !A.canWriteFile(req.user, file) || !A.canWrite(req.user, parentFolder)) {
    return res.status(403).json({ error: 'Write access is required to extract this archive' });
  }
  if (!/\.zip$/i.test(file.original_name)) {
    return res.status(400).json({ error: 'Only ZIP archives can be extracted' });
  }

  const encryptionKey = getEncryptionKey();
  if (file.encrypted && !encryptionKey) {
    return res.status(503).json({ error: 'File encryption key is unavailable; this archive cannot be extracted.' });
  }

  let tempDir;
  let clearArchiveCleanup;
  try {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fileshare-extract-'));
    const archivePath = absPath(path.posix.join(parentFolder.disk_path, file.stored_name));
    if (!fs.existsSync(archivePath)) return res.status(404).json({ error: 'Archive missing on disk' });
    let clearArchive = archivePath;
    if (file.encrypted) {
      const decrypted = await decryptFileToTemp(archivePath, encryptionKey);
      clearArchive = decrypted.path;
      clearArchiveCleanup = decrypted.cleanup;
    }
    const currentBytes = getUserUsedStorageBytes(req.user.id);
    const storageLimitBytes = getUserStorageLimitBytes(req.user.id);
    const availableBytes = Math.max(0, storageLimitBytes - currentBytes);
    const extractedRoot = path.join(tempDir, 'contents');
    await fs.promises.mkdir(extractedRoot);
    const extracted = await extractZipToTemp(clearArchive, extractedRoot, availableBytes);
    if (currentBytes + extracted.totalBytes > storageLimitBytes) {
      return res.status(413).json({
        error: 'Extracted files exceed your storage limit',
        usedBytes: currentBytes,
        limitBytes: storageLimitBytes,
      });
    }

    const baseName = path.basename(file.original_name, path.extname(file.original_name));
    const folderName = uniqueFolderName(parentFolder, baseName);
    const stagedDir = path.join(tempDir, 'encrypted');
    await fs.promises.mkdir(stagedDir);
    const stagedEntries = [];
    for (let index = 0; index < extracted.files.length; index += 1) {
      const entry = extracted.files[index];
      const stagedPath = path.join(stagedDir, `${index}.encrypted`);
      const size = await encryptFileToPath(entry.path, stagedPath, encryptionKey);
      stagedEntries.push({
        path: stagedPath,
        size,
        mime: entry.mime,
        relativePath: path.posix.join(folderName, entry.relativePath),
      });
    }
    const directories = [
      folderName,
      ...extracted.directories.map((directory) => path.posix.join(folderName, directory)),
    ];
    storeStagedFiles(req.user, parentFolder, stagedEntries, directories);
    audit(req.user.id, 'file.extract', `${file.original_name} -> ${folderName}`);
    res.status(201).json({ folder: { name: folderName }, files: stagedEntries.length });
  } catch (error) {
    next(error);
  } finally {
    if (clearArchiveCleanup) {
      await clearArchiveCleanup()
        .catch((error) => console.error('Failed to remove decrypted archive temporary file:', error));
    }
    if (tempDir) {
      await fs.promises.rm(tempDir, { recursive: true, force: true })
        .catch((error) => console.error('Failed to remove extraction temporary files:', error));
    }
  }
});

router.get('/:id/download', (req, res) => {
  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(Number(req.params.id));
  if (!file) return res.status(404).json({ error: 'File not found' });
  const folder = A.getFolder(file.folder_id);
  if (!A.canReadFile(req.user, file)) return res.status(403).json({ error: 'No access to this file' });

  const full = absPath(path.posix.join(folder.disk_path, file.stored_name));
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'File missing on disk' });
  audit(req.user.id, 'file.download', file.original_name);
  const markFileUsed = () => {
    db.prepare('UPDATE files SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?').run(file.id);
  };
  if (!file.encrypted) {
    return res.download(full, file.original_name, (error) => {
      if (error) {
        if (!res.headersSent) res.status(500).json({ error: 'Unable to send the file' });
        return;
      }
      markFileUsed();
    });
  }

  const encryptionKey = getEncryptionKey();
  if (!encryptionKey) {
    return res.status(503).json({ error: 'File encryption key is unavailable; encrypted files cannot be downloaded.' });
  }

  streamDecryptedFile(full, encryptionKey, res, file.original_name, file.mime)
    .then(() => {
      markFileUsed();
    })
    .catch((error) => {
      console.error('File decryption failed:', error);
      if (!res.headersSent) res.status(500).json({ error: 'Unable to decrypt file' });
    });
});

router.post('/:id/rename', (req, res) => {
  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(Number(req.params.id));
  if (!file) return res.status(404).json({ error: 'File not found' });
  const folder = A.getFolder(file.folder_id);
  if (!folder) return res.status(404).json({ error: 'File folder not found' });
  if (!A.canWriteFile(req.user, file)) return res.status(403).json({ error: 'Read & write access required' });

  const requestedName = req.body?.name;
  if (typeof requestedName !== 'string' || !requestedName.trim()) {
    return res.status(400).json({ error: 'A new file name is required' });
  }
  const newName = safeName(requestedName);
  if (newName === file.original_name) return res.status(400).json({ error: 'File already has that name' });
  if (db.prepare('SELECT 1 FROM files WHERE folder_id = ? AND original_name = ? AND id != ?')
    .get(file.folder_id, newName, file.id)) {
    return res.status(409).json({ error: 'A file with that name already exists in this folder' });
  }

  const oldPath = absPath(path.posix.join(folder.disk_path, file.stored_name));
  const newPath = absPath(path.posix.join(folder.disk_path, newName));
  if (oldPath !== newPath && fs.existsSync(newPath)) {
    return res.status(409).json({ error: 'A file already exists on disk with that name' });
  }

  if (oldPath !== newPath) fs.renameSync(oldPath, newPath);
  try {
    db.prepare('UPDATE files SET original_name = ?, stored_name = ? WHERE id = ?')
      .run(newName, newName, file.id);
  } catch (error) {
    if (oldPath !== newPath) fs.renameSync(newPath, oldPath);
    throw error;
  }

  audit(req.user.id, 'file.rename', `${file.original_name} -> ${newName}`);
  res.json({ ok: true, id: file.id, name: newName });
});

router.delete('/:id', (req, res) => {
  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(Number(req.params.id));
  if (!file) return res.status(404).json({ error: 'File not found' });
  const folder = A.getFolder(file.folder_id);
  if (!A.canWriteFile(req.user, file)) return res.status(403).json({ error: 'Read & write access required' });

  fs.rmSync(absPath(path.posix.join(folder.disk_path, file.stored_name)), { force: true });
  db.prepare('DELETE FROM files WHERE id = ?').run(file.id); // cascades to file_permissions
  audit(req.user.id, 'file.delete', file.original_name);
  res.json({ ok: true });
});

// Move file to another folder
router.post('/:id/move', (req, res) => {
  const fileId = Number(req.params.id);
  const targetFolderId = Number(req.body?.targetFolderId);

  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(fileId);
  if (!file) return res.status(404).json({ error: 'File not found' });

  const sourceFolder = A.getFolder(file.folder_id);
  if (!sourceFolder) return res.status(404).json({ error: 'Source folder not found' });
  if (!A.canWriteFile(req.user, file)) return res.status(403).json({ error: 'Write access required on source file' });

  const targetFolder = A.getFolder(targetFolderId);
  if (!targetFolder) return res.status(404).json({ error: 'Target folder not found' });
  if (!A.canWrite(req.user, targetFolder)) return res.status(403).json({ error: 'Write access required on target folder' });

  // Disallow moving across teams for non-admin
  if (!['super_admin', 'infra'].includes(req.user.role) && sourceFolder.team_id !== targetFolder.team_id) {
    return res.status(403).json({ error: 'Cannot move files across different teams' });
  }

  if (sourceFolder.id === targetFolder.id) {
    return res.status(400).json({ error: 'File is already in this folder' });
  }

  const sourceFullPath = absPath(path.posix.join(sourceFolder.disk_path, file.stored_name));
  const targetDir = absPath(targetFolder.disk_path);
  fs.mkdirSync(targetDir, { recursive: true });

  const newCandidateName = uniqueName(targetDir, file.stored_name);
  const targetFullPath = path.join(targetDir, newCandidateName);

  fs.renameSync(sourceFullPath, targetFullPath);
  try {
    db.prepare('UPDATE files SET folder_id = ?, stored_name = ? WHERE id = ?')
      .run(targetFolder.id, newCandidateName, file.id);
  } catch (error) {
    fs.renameSync(targetFullPath, sourceFullPath);
    throw error;
  }

  audit(req.user.id, 'file.move', `${file.original_name} from ${sourceFolder.disk_path} to ${targetFolder.disk_path}`);
  res.json({ ok: true, file: { id: file.id, name: file.original_name, folder_id: targetFolder.id } });
});

// ----- File Permissions -----
router.get('/:id/permissions', (req, res) => {
  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(Number(req.params.id));
  if (!file) return res.status(404).json({ error: 'File not found' });
  const folder = A.getFolder(file.folder_id);
  if (!folder || !A.canManagePermissions(req.user, folder)) return res.status(403).json({ error: 'Not allowed' });

  const explicitPerms = db
    .prepare(`SELECT p.id, p.file_id, p.user_id, u.username, u.role, p.access
              FROM file_permissions p JOIN users u ON u.id = p.user_id
              WHERE p.file_id = ? ORDER BY u.username`)
    .all(file.id);

  res.json(explicitPerms);
});

router.post('/:id/permissions', (req, res) => {
  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(Number(req.params.id));
  if (!file) return res.status(404).json({ error: 'File not found' });
  const folder = A.getFolder(file.folder_id);
  if (!folder || !A.canManagePermissions(req.user, folder)) return res.status(403).json({ error: 'Not allowed' });

  const { userId, access } = req.body || {};
  if (!['read', 'read_write', 'none'].includes(access)) {
    return res.status(400).json({ error: 'Invalid access level (must be read, read_write, or none)' });
  }

  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(userId));
  if (!target || !A.canGrantTo(req.user, target, folder)) {
    return res.status(403).json({ error: 'You cannot grant/restrict access for this user' });
  }

  if (access !== 'none' && A.RANK[access] > A.RANK[A.roleCap(target.role)]) {
    return res.status(403).json({ error: `Admin policy limits ${target.role} to ${A.roleCap(target.role)}` });
  }

  db.prepare(`INSERT INTO file_permissions (file_id, user_id, access, granted_by) VALUES (?,?,?,?)
              ON CONFLICT(file_id, user_id) DO UPDATE SET access = excluded.access, granted_by = excluded.granted_by`)
    .run(file.id, target.id, access, req.user.id);

  if (access !== 'none' && target.id !== req.user.id) {
    db.prepare('INSERT INTO share_notifications (user_id, item_type, item_name, shared_by) VALUES (?, ?, ?, ?)')
      .run(target.id, 'file', file.original_name, req.user.id);
  }

  audit(req.user.id, 'file_permission.set', `${target.username} set to ${access} on ${file.original_name}`);
  res.json({ ok: true });
});

router.delete('/:id/permissions/:userId', (req, res) => {
  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(Number(req.params.id));
  if (!file) return res.status(404).json({ error: 'File not found' });
  const folder = A.getFolder(file.folder_id);
  if (!folder || !A.canManagePermissions(req.user, folder)) return res.status(403).json({ error: 'Not allowed' });

  db.prepare('DELETE FROM file_permissions WHERE file_id = ? AND user_id = ?')
    .run(file.id, Number(req.params.userId));

  audit(req.user.id, 'file_permission.reset', `user ${req.params.userId} on ${file.original_name}`);
  res.json({ ok: true });
});

module.exports = router;
