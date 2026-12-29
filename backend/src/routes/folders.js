const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const A = require('../services/access');
const { isGroupWideAccessEnabled } = require('../services/settings');
const { safeName, absPath } = require('../utils/fsSafe');
const { audit } = require('../services/audit');

const router = express.Router();
router.use(auth);

// Build breadcrumb trail, only including folders the user can read
function trail(folder, user) {
  const crumbs = [];
  let f = folder;
  while (f) {
    if (A.canRead(user, f)) crumbs.unshift({ id: f.id, name: f.name });
    f = f.parent_id ? A.getFolder(f.parent_id) : null;
  }
  return crumbs;
}

// Get list of folders the user can move items into
router.get('/movable-targets', (req, res) => {
  const folders = db.prepare('SELECT id, name, parent_id, team_id FROM folders ORDER BY name').all();
  res.json(folders
    .filter((folder) => A.canReadFolderEntry(req.user, folder))
    .map(({ id, name, parent_id, ...folder }) => ({
      id,
      name,
      parent_id,
      canMoveInto: A.canWrite(req.user, { id, name, parent_id, ...folder }),
    })));
});

// List folder contents. No ?parent= means the user's entry points.
router.get('/', (req, res) => {
  const user = req.user;
  const parentId = req.query.parent ? Number(req.query.parent) : null;

  if (!parentId) {
    let rows;
    if (['admin', 'super_admin', 'infra'].includes(user.role)) {
      rows = db.prepare('SELECT * FROM folders WHERE parent_id IS NULL ORDER BY name').all();
    } else if (['reporting_manager', 'team_lead'].includes(user.role) || (isGroupWideAccessEnabled() && user.team_id)) {
      rows = db.prepare('SELECT * FROM folders WHERE parent_id IS NULL AND team_id = ? ORDER BY name').all(user.team_id);
    } else {
      rows = [];
    }
    if (!['admin', 'super_admin', 'infra'].includes(user.role)) {
      const sharedFolders = db.prepare(`SELECT f.* FROM folders f
                                        JOIN folder_permissions p ON p.folder_id = f.id
                                        WHERE p.user_id = ?`).all(user.id);
      rows = [...new Map([...rows, ...sharedFolders].map((f) => [f.id, f])).values()];
    }
    rows = rows.filter((f) => A.canReadFolderEntry(user, f));
    const sharedFiles = ['admin', 'super_admin', 'infra'].includes(user.role) ? [] :
      db.prepare(`SELECT f.id, f.folder_id, f.original_name, f.size, f.mime, f.created_at, f.last_used_at,
                         u.username AS uploaded_by, folder.name AS folder_name, folder.team_id
                  FROM files f
                  JOIN folders folder ON folder.id = f.folder_id
                  JOIN file_permissions p ON p.file_id = f.id
                  LEFT JOIN users u ON u.id = f.uploaded_by
                  WHERE p.user_id = ? AND p.access IN ('read', 'read_write')
                  ORDER BY f.original_name`).all(user.id)
        .filter((file) => !A.canRead(user, A.getFolder(file.folder_id)) && A.canReadFile(user, file))
        .map((file) => ({ ...file, access: A.getFileAccess(user, file) }));
    return res.json({
      current: null,
      breadcrumbs: [],
      access: 'none',
      canManage: false,
      canCreateFolders: false,
      folders: rows.map((f) => ({ ...f, access: A.getAccess(user, f) })),
      files: sharedFiles,
    });
  }

  const current = A.getFolder(parentId);
  if (!current || !A.canReadFolderEntry(user, current)) {
    return res.status(403).json({ error: 'No access to this folder' });
  }

  db.prepare('UPDATE folders SET last_used_at = CURRENT_TIMESTAMP WHERE id = ?').run(current.id);
  current.last_used_at = db.prepare('SELECT last_used_at FROM folders WHERE id = ?').get(current.id).last_used_at;

  const folders = db
    .prepare('SELECT * FROM folders WHERE parent_id = ? ORDER BY name')
    .all(parentId)
    .filter((f) => A.canRead(user, f));

  const rawFiles = db
    .prepare(`SELECT f.id, f.folder_id, f.original_name, f.size, f.mime, f.created_at, f.last_used_at,
                     u.username AS uploaded_by, folder.name AS folder_name, folder.team_id
              FROM files f LEFT JOIN users u ON u.id = f.uploaded_by
              JOIN folders folder ON folder.id = f.folder_id
              WHERE f.folder_id = ? ORDER BY f.original_name`)
    .all(parentId);

  // Filter files by file-level permission and attach file access
  const files = rawFiles
    .filter((file) => A.canReadFile(user, file))
    .map((file) => ({
      ...file,
      access: A.getFileAccess(user, file),
    }));

  res.json({
    current,
    breadcrumbs: trail(current, user),
    access: A.canRead(user, current) ? A.getAccess(user, current) : 'read',
    canManage: A.canManagePermissions(user, current),
    canCreateFolders: user.role !== 'intern' && A.canRead(user, current),
    folders: folders.map((f) => ({ ...f, access: A.getAccess(user, f) })),
    files,
  });
});

// Create sub-folder (requires folder access; interns cannot create folders)
router.post('/', (req, res) => {
  const name = safeName(req.body?.name || '');
  const parent = A.getFolder(Number(req.body?.parentId));
  if (!parent) return res.status(400).json({ error: 'Parent folder is required' });
  if (req.user.role === 'intern' || !A.canRead(req.user, parent)) {
    return res.status(403).json({ error: 'Folder access required; interns cannot create folders' });
  }

  const rel = path.posix.join(parent.disk_path, name);
  if (db.prepare('SELECT 1 FROM folders WHERE disk_path = ?').get(rel)) {
    return res.status(409).json({ error: 'A folder with that name already exists here' });
  }

  fs.mkdirSync(absPath(rel), { recursive: true });
  const info = db
    .prepare(`INSERT INTO folders (name, parent_id, team_id, disk_path, created_by)
              VALUES (?,?,?,?,?)`)
    .run(name, parent.id, parent.team_id, rel, req.user.id);

  audit(req.user.id, 'folder.create', rel);
  res.status(201).json({ id: info.lastInsertRowid, name });
});

router.post('/:id/rename', requireRole('super_admin'), (req, res) => {
  const folder = A.getFolder(Number(req.params.id));
  if (!folder) return res.status(404).json({ error: 'Folder not found' });
  if (!folder.parent_id) return res.status(400).json({ error: 'Team root folders cannot be renamed' });

  const requestedName = req.body?.name;
  if (typeof requestedName !== 'string' || !requestedName.trim()) {
    return res.status(400).json({ error: 'A new folder name is required' });
  }
  const newName = safeName(requestedName);
  if (newName === folder.name) return res.status(400).json({ error: 'Folder already has that name' });

  const oldRelPath = folder.disk_path;
  const parent = A.getFolder(folder.parent_id);
  if (!parent) return res.status(404).json({ error: 'Parent folder not found' });
  const newRelPath = path.posix.join(parent.disk_path, newName);
  if (db.prepare('SELECT 1 FROM folders WHERE disk_path = ? AND id != ?').get(newRelPath, folder.id)) {
    return res.status(409).json({ error: 'A folder with that name already exists here' });
  }

  const oldPath = absPath(oldRelPath);
  const newPath = absPath(newRelPath);
  if (fs.existsSync(newPath)) {
    return res.status(409).json({ error: 'A directory already exists on disk with that name' });
  }

  fs.renameSync(oldPath, newPath);
  try {
    const renameTx = db.transaction(() => {
      const descendants = db.prepare(`SELECT id, disk_path FROM folders
                                      WHERE id != ? AND substr(disk_path, 1, ?) = ?`)
        .all(folder.id, oldRelPath.length + 1, `${oldRelPath}/`);
      db.prepare('UPDATE folders SET name = ?, disk_path = ? WHERE id = ?')
        .run(newName, newRelPath, folder.id);
      for (const descendant of descendants) {
        const updatedPath = newRelPath + descendant.disk_path.slice(oldRelPath.length);
        db.prepare('UPDATE folders SET disk_path = ? WHERE id = ?').run(updatedPath, descendant.id);
      }
    });
    renameTx();
  } catch (error) {
    fs.renameSync(newPath, oldPath);
    throw error;
  }

  audit(req.user.id, 'folder.rename', `${oldRelPath} -> ${newRelPath}`);
  res.json({ ok: true, id: folder.id, name: newName, disk_path: newRelPath });
});

// Move folder to another folder
router.post('/:id/move', (req, res) => {
  const folderId = Number(req.params.id);
  const targetFolderId = Number(req.body?.targetFolderId);

  const folder = A.getFolder(folderId);
  if (!folder) return res.status(404).json({ error: 'Folder not found' });
  if (!folder.parent_id) return res.status(400).json({ error: 'Team root folders cannot be moved' });
  if (!A.canWrite(req.user, folder)) return res.status(403).json({ error: 'Write access required on source folder' });

  const targetFolder = A.getFolder(targetFolderId);
  if (!targetFolder) return res.status(404).json({ error: 'Target folder not found' });
  if (!A.canWrite(req.user, targetFolder)) return res.status(403).json({ error: 'Write access required on target folder' });

  // Disallow moving across teams for non-admin
  if (!['admin', 'super_admin', 'infra'].includes(req.user.role) && folder.team_id !== targetFolder.team_id) {
    return res.status(403).json({ error: 'Cannot move folders across different teams' });
  }

  // Prevent moving into itself or its descendants
  const chain = A.chainToRoot(targetFolder);
  if (chain.some((f) => f.id === folder.id)) {
    return res.status(400).json({ error: 'Cannot move a folder into itself or a subfolder' });
  }

  const oldRelPath = folder.disk_path;
  const newRelPath = path.posix.join(targetFolder.disk_path, folder.name);

  if (oldRelPath === newRelPath) {
    return res.status(400).json({ error: 'Folder is already in that location' });
  }

  if (db.prepare('SELECT 1 FROM folders WHERE disk_path = ? AND id != ?').get(newRelPath, folder.id)) {
    return res.status(409).json({ error: 'A folder with that name already exists in the target destination' });
  }

  const oldAbs = absPath(oldRelPath);
  const newAbs = absPath(newRelPath);

  if (fs.existsSync(newAbs)) {
    return res.status(409).json({ error: 'A directory already exists on disk at destination' });
  }

  const descendants = db.prepare(`SELECT id, disk_path FROM folders
                                  WHERE id != ? AND substr(disk_path, 1, ?) = ?`)
    .all(folder.id, oldRelPath.length + 1, `${oldRelPath}/`);
  const moveTx = db.transaction(() => {
    db.prepare('UPDATE folders SET parent_id = ?, team_id = ?, disk_path = ? WHERE id = ?')
      .run(targetFolder.id, targetFolder.team_id, newRelPath, folder.id);

    for (const descendant of descendants) {
      const updatedPath = newRelPath + descendant.disk_path.slice(oldRelPath.length);
      db.prepare('UPDATE folders SET disk_path = ?, team_id = ? WHERE id = ?')
        .run(updatedPath, targetFolder.team_id, descendant.id);
    }
  });

  fs.renameSync(oldAbs, newAbs);
  try {
    moveTx();
  } catch (error) {
    fs.renameSync(newAbs, oldAbs);
    throw error;
  }

  audit(req.user.id, 'folder.move', `${oldRelPath} -> ${newRelPath}`);
  res.json({ ok: true, name: folder.name, disk_path: newRelPath });
});

// Delete folder (read & write required; team root folders can't be deleted)
router.delete('/:id', (req, res) => {
  const folder = A.getFolder(Number(req.params.id));
  if (!folder) return res.status(404).json({ error: 'Not found' });
  if (!folder.parent_id) return res.status(400).json({ error: 'Team root folders cannot be deleted' });
  if (!A.canWrite(req.user, folder)) return res.status(403).json({ error: 'Read & write access required' });

  fs.rmSync(absPath(folder.disk_path), { recursive: true, force: true });
  db.prepare('DELETE FROM folders WHERE id = ?').run(folder.id); // cascades to files + permissions
  audit(req.user.id, 'folder.delete', folder.disk_path);
  res.json({ ok: true });
});

// ----- Permissions -----
router.get('/:id/permissions', (req, res) => {
  const folder = A.getFolder(Number(req.params.id));
  if (!folder || !A.canManagePermissions(req.user, folder)) return res.status(403).json({ error: 'Not allowed' });
  res.json(
    db
      .prepare(`SELECT p.id, p.user_id, u.username, u.role, p.access
                FROM folder_permissions p JOIN users u ON u.id = p.user_id
                WHERE p.folder_id = ? ORDER BY u.username`)
      .all(folder.id)
  );
});

router.post('/:id/permissions', (req, res) => {
  const folder = A.getFolder(Number(req.params.id));
  const { userId, access } = req.body || {};
  if (!folder || !A.canManagePermissions(req.user, folder)) return res.status(403).json({ error: 'Not allowed' });
  if (!['read', 'read_write'].includes(access)) return res.status(400).json({ error: 'Invalid access level' });

  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(userId));
  if (!target || !A.canGrantTo(req.user, target, folder)) {
    return res.status(403).json({ error: 'You cannot grant access to this user' });
  }
  if (A.RANK[access] > A.RANK[A.roleCap(target.role)]) {
    return res.status(403).json({ error: `Admin policy limits ${target.role} to ${A.roleCap(target.role)}` });
  }

  db.prepare(`INSERT INTO folder_permissions (folder_id, user_id, access, granted_by) VALUES (?,?,?,?)
              ON CONFLICT(folder_id, user_id) DO UPDATE SET access = excluded.access, granted_by = excluded.granted_by`)
    .run(folder.id, target.id, access, req.user.id);

  if (target.id !== req.user.id) {
    db.prepare('INSERT INTO share_notifications (user_id, item_type, item_name, shared_by) VALUES (?, ?, ?, ?)')
      .run(target.id, 'folder', folder.name, req.user.id);
  }

  audit(req.user.id, 'permission.grant', `${target.username} ${access} on ${folder.disk_path}`);
  res.json({ ok: true });
});

router.delete('/:id/permissions/:userId', (req, res) => {
  const folder = A.getFolder(Number(req.params.id));
  if (!folder || !A.canManagePermissions(req.user, folder)) return res.status(403).json({ error: 'Not allowed' });
  db.prepare('DELETE FROM folder_permissions WHERE folder_id = ? AND user_id = ?')
    .run(folder.id, Number(req.params.userId));
  audit(req.user.id, 'permission.revoke', `user ${req.params.userId} on ${folder.disk_path}`);
  res.json({ ok: true });
});

module.exports = router;
