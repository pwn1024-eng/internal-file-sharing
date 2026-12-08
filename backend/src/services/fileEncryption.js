const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');
const { FILE_ENCRYPTION_KEY } = require('../config');
const { safeName, uniqueName } = require('../utils/fsSafe');

const MAGIC = Buffer.from('FSENC01');
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const HEADER_LENGTH = MAGIC.length + IV_LENGTH;

function getEncryptionKey() {
  if (!/^[\da-f]{64}$/i.test(FILE_ENCRYPTION_KEY)) return null;
  return Buffer.from(FILE_ENCRYPTION_KEY, 'hex');
}

function createEncryptedStorage() {
  return {
    _handleFile(req, file, callback) {
      const key = req.fileEncryptionKey;
      req.reservedUploadNames = req.reservedUploadNames || new Set();
      const filename = uniqueName(req.targetDir, safeName(file.originalname), req.reservedUploadNames);
      const filePath = path.join(req.targetDir, filename);
      const iv = crypto.randomBytes(IV_LENGTH);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const output = fs.createWriteStream(filePath, { flags: 'wx', mode: 0o600 });
      let size = 0;
      file.stream.on('data', (chunk) => {
        size += chunk.length;
      });
      output.write(Buffer.concat([MAGIC, iv]));

      pipeline(file.stream, cipher, output)
        .then(() => fs.promises.appendFile(filePath, cipher.getAuthTag()))
        .then(() => callback(null, {
          destination: req.targetDir,
          filename,
          path: filePath,
          size,
          encrypted: true,
        }))
        .catch((error) => {
          fs.rm(filePath, { force: true }, () => callback(error));
        });
    },

    _removeFile(req, file, callback) {
      fs.rm(file.path, { force: true }, callback);
    },
  };
}

async function encryptFileToPath(sourcePath, destinationPath, key) {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const output = fs.createWriteStream(destinationPath, { flags: 'wx', mode: 0o600 });
  try {
    output.write(Buffer.concat([MAGIC, iv]));
    await pipeline(fs.createReadStream(sourcePath), cipher, output);
    await fs.promises.appendFile(destinationPath, cipher.getAuthTag());
    return (await fs.promises.stat(sourcePath)).size;
  } catch (error) {
    await fs.promises.rm(destinationPath, { force: true });
    throw error;
  }
}

async function decryptFileToTemp(filePath, key) {
  const handle = await fs.promises.open(filePath, 'r');
  let tempDir;
  let tempPath;
  try {
    const stats = await handle.stat();
    if (stats.size < HEADER_LENGTH + TAG_LENGTH) {
      throw new Error('Encrypted file is truncated');
    }

    const header = Buffer.alloc(HEADER_LENGTH);
    const tag = Buffer.alloc(TAG_LENGTH);
    await handle.read(header, 0, HEADER_LENGTH, 0);
    await handle.read(tag, 0, TAG_LENGTH, stats.size - TAG_LENGTH);
    if (!header.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw new Error('Encrypted file has an invalid header');
    }

    const iv = header.subarray(MAGIC.length);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);

    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fileshare-decrypt-'));
    tempPath = path.join(tempDir, 'download');
    const encryptedLength = stats.size - HEADER_LENGTH - TAG_LENGTH;
    const encryptedStream = encryptedLength
      ? fs.createReadStream(filePath, {
        start: HEADER_LENGTH,
        end: HEADER_LENGTH + encryptedLength - 1,
      })
      : Readable.from([]);
    await pipeline(
      encryptedStream,
      decipher,
      fs.createWriteStream(tempPath, { flags: 'wx', mode: 0o600 })
    );

    return {
      path: tempPath,
      cleanup: async () => {
        await fs.promises.rm(tempDir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    if (tempDir) await fs.promises.rm(tempDir, { recursive: true, force: true });
    throw error;
  } finally {
    await handle.close();
  }
}

module.exports = {
  createEncryptedStorage,
  decryptFileToTemp,
  encryptFileToPath,
  getEncryptionKey,
};
