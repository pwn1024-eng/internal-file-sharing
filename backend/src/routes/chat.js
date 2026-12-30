const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { STORAGE_ROOT, MAX_FILE_MB } = require('../config');
const { safeName } = require('../utils/fsSafe');
const { getUserStorageLimitBytes, getUserUsedStorageBytes } = require('../services/settings');

const router = express.Router();
router.use(auth);

const CHAT_STORAGE_DIR = path.join(STORAGE_ROOT, '_chat');
fs.mkdirSync(CHAT_STORAGE_DIR, { recursive: true });

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/avif',
]);

const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.avif']);
const MAX_CHAT_IMAGE_BYTES = Math.min(Number(MAX_FILE_MB || 25), 25) * 1024 * 1024;

const chatUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, CHAT_STORAGE_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const safeExt = ALLOWED_IMAGE_EXTS.has(ext) ? ext : '.png';
      cb(null, `${crypto.randomBytes(16).toString('hex')}${safeExt}`);
    },
  }),
  limits: { fileSize: MAX_CHAT_IMAGE_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase();
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_IMAGE_MIMES.has(mime) || (ext && !ALLOWED_IMAGE_EXTS.has(ext))) {
      const err = new Error('Only image files are allowed in chat (videos and other files are not permitted)');
      err.status = 400;
      return cb(err);
    }
    cb(null, true);
  },
});

const handleChatUpload = (req, res, next) => {
  if (!req.is('multipart/form-data')) return next();
  chatUpload.single('image')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: `Chat image must be under ${Math.round(MAX_CHAT_IMAGE_BYTES / (1024 * 1024))} MB` });
    }
    return res.status(err.status || 400).json({ error: err.message || 'Invalid image upload' });
  });
};

const ALLOWED_REACTIONS = new Set(['👍', '❤️', '😂', '😮', '😢', '🎉']);

const getMessageReactions = (messageIds, currentUserId) => {
  if (!messageIds.length) return new Map();
  const placeholders = messageIds.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT message_id, emoji, user_id
    FROM chat_message_reactions
    WHERE message_id IN (${placeholders})
    ORDER BY id ASC
  `).all(...messageIds);

  const byMessage = new Map();
  for (const row of rows) {
    let emojiMap = byMessage.get(row.message_id);
    if (!emojiMap) {
      emojiMap = new Map();
      byMessage.set(row.message_id, emojiMap);
    }
    let entry = emojiMap.get(row.emoji);
    if (!entry) {
      entry = { emoji: row.emoji, count: 0, reacted: false };
      emojiMap.set(row.emoji, entry);
    }
    entry.count += 1;
    if (row.user_id === currentUserId) entry.reacted = true;
  }

  const result = new Map();
  for (const [messageId, emojiMap] of byMessage.entries()) {
    result.set(messageId, Array.from(emojiMap.values()));
  }
  return result;
};

const formatMessageRow = (row, reactions = []) => ({
  id: row.id,
  sender_id: row.sender_id,
  recipient_id: row.recipient_id,
  body: row.body,
  image_name: row.image_name || null,
  image_mime: row.image_mime || null,
  image_size: Number(row.image_size || 0),
  has_image: Boolean(row.image_path),
  reactions,
  created_at: row.created_at,
  read_at: row.read_at,
});

router.get('/users', (req, res) => {
  res.json(db.prepare(`
    SELECT u.id, u.username, u.role, u.team_id, t.name AS team_name
    FROM users u LEFT JOIN teams t ON t.id = u.team_id
    WHERE u.status = 'active' AND u.id != ?
    ORDER BY u.username
  `).all(req.user.id));
});

router.get('/notifications/cursor', (req, res) => {
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) AS cursor FROM chat_messages WHERE recipient_id = ?')
    .get(req.user.id);
  res.json({ cursor: row.cursor });
});

router.get('/notifications', (req, res) => {
  const after = Number(req.query.after || 0);
  if (!Number.isSafeInteger(after) || after < 0) return res.status(400).json({ error: 'Invalid notification cursor' });
  const rows = db.prepare(`
    SELECT m.id, m.body, m.image_path, m.created_at, u.username AS sender
    FROM chat_messages m JOIN users u ON u.id = m.sender_id
    WHERE m.recipient_id = ? AND m.id > ?
    ORDER BY m.id ASC LIMIT 50
  `).all(req.user.id, after);
  res.json(rows.map((row) => ({
    id: row.id,
    body: row.body || (row.image_path ? '📷 Sent an image' : ''),
    has_image: Boolean(row.image_path),
    created_at: row.created_at,
    sender: row.sender,
  })));
});

router.get('/conversations', (req, res) => {
  res.json(db.prepare(`
    SELECT u.id, u.username, u.role, t.name AS team_name,
      (SELECT CASE WHEN m.body != '' THEN m.body ELSE '📷 Image' END
       FROM chat_messages m
       WHERE (m.sender_id = ? AND m.recipient_id = u.id)
          OR (m.sender_id = u.id AND m.recipient_id = ?)
       ORDER BY m.id DESC LIMIT 1) AS last_message,
      (SELECT created_at FROM chat_messages m
       WHERE (m.sender_id = ? AND m.recipient_id = u.id)
          OR (m.sender_id = u.id AND m.recipient_id = ?)
       ORDER BY m.id DESC LIMIT 1) AS last_message_at,
      (SELECT COUNT(*) FROM chat_messages m
       WHERE m.sender_id = u.id AND m.recipient_id = ? AND m.read_at IS NULL) AS unread_count
    FROM users u LEFT JOIN teams t ON t.id = u.team_id
    WHERE u.status = 'active' AND u.id != ?
      AND EXISTS (SELECT 1 FROM chat_messages m
                  WHERE (m.sender_id = ? AND m.recipient_id = u.id)
                     OR (m.sender_id = u.id AND m.recipient_id = ?))
    ORDER BY last_message_at DESC
  `).all(req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id));
});

router.get('/messages/:messageId/image', (req, res) => {
  const messageId = Number(req.params.messageId);
  if (!Number.isInteger(messageId)) return res.status(400).json({ error: 'Invalid message id' });

  const message = db.prepare(`
    SELECT id, sender_id, recipient_id, image_name, image_path, image_mime
    FROM chat_messages
    WHERE id = ?
  `).get(messageId);

  if (!message || !message.image_path) return res.status(404).json({ error: 'Image not found' });
  if (message.sender_id !== req.user.id && message.recipient_id !== req.user.id) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const filePath = path.resolve(CHAT_STORAGE_DIR, path.basename(message.image_path));
  if (!filePath.startsWith(CHAT_STORAGE_DIR + path.sep) || !fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Image missing on disk' });
  }

  res.setHeader('Content-Type', message.image_mime || 'image/png');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(filePath);
});

router.get('/:userId/messages', (req, res) => {
  const recipientId = Number(req.params.userId);
  if (!Number.isInteger(recipientId) || recipientId === req.user.id) {
    return res.status(400).json({ error: 'Invalid chat recipient' });
  }
  const target = db.prepare("SELECT id, username, role, team_id FROM users WHERE id = ? AND status = 'active'").get(recipientId);
  if (!target) return res.status(404).json({ error: 'User not found' });

  const rawMessages = db.prepare(`
    SELECT id, sender_id, recipient_id, body, image_name, image_path, image_mime, image_size, created_at, read_at
    FROM chat_messages
    WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
    ORDER BY id ASC LIMIT 200
  `).all(req.user.id, recipientId, recipientId, req.user.id);

  const reactionsByMessage = getMessageReactions(rawMessages.map((m) => m.id), req.user.id);
  const messages = rawMessages.map((row) => formatMessageRow(row, reactionsByMessage.get(row.id) || []));

  db.prepare('UPDATE chat_messages SET read_at = CURRENT_TIMESTAMP WHERE sender_id = ? AND recipient_id = ? AND read_at IS NULL')
    .run(recipientId, req.user.id);
  res.json({ user: target, messages });
});

router.post('/:userId/messages', handleChatUpload, (req, res) => {
  const recipientId = Number(req.params.userId);
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  const uploadedFile = req.file || null;

  const cleanupUploadedFile = () => {
    if (uploadedFile?.path) fs.rmSync(uploadedFile.path, { force: true });
  };

  if (!Number.isInteger(recipientId) || recipientId === req.user.id) {
    cleanupUploadedFile();
    return res.status(400).json({ error: 'Invalid chat recipient' });
  }
  if (!body && !uploadedFile) {
    return res.status(400).json({ error: 'Message text or an image is required' });
  }
  if (body.length > 2000) {
    cleanupUploadedFile();
    return res.status(400).json({ error: 'Message must be 2000 characters or fewer' });
  }

  const target = db.prepare("SELECT id FROM users WHERE id = ? AND status = 'active'").get(recipientId);
  if (!target) {
    cleanupUploadedFile();
    return res.status(404).json({ error: 'User not found' });
  }

  const messageBytes = Buffer.byteLength(body, 'utf8');
  const imageBytes = uploadedFile ? uploadedFile.size : 0;
  const incomingBytes = messageBytes + imageBytes;
  const currentBytes = getUserUsedStorageBytes(req.user.id);
  const storageLimitBytes = getUserStorageLimitBytes(req.user.id);

  if (currentBytes + incomingBytes > storageLimitBytes) {
    cleanupUploadedFile();
    return res.status(413).json({
      error: 'Message or image exceeds your storage limit',
      usedBytes: currentBytes,
      limitBytes: storageLimitBytes,
    });
  }

  const imageName = uploadedFile ? safeName(uploadedFile.originalname || 'image.png') : null;
  const imagePath = uploadedFile ? path.basename(uploadedFile.path) : null;
  const imageMime = uploadedFile ? uploadedFile.mimetype : null;

  const result = db.prepare(`
    INSERT INTO chat_messages (sender_id, recipient_id, body, image_name, image_path, image_mime, image_size)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(req.user.id, recipientId, body, imageName, imagePath, imageMime, imageBytes);

  const created = db.prepare(`
    SELECT id, sender_id, recipient_id, body, image_name, image_path, image_mime, image_size, created_at, read_at
    FROM chat_messages WHERE id = ?
  `).get(result.lastInsertRowid);

  res.status(201).json(formatMessageRow(created, []));
});

router.post('/messages/:messageId/reactions', (req, res) => {
  const messageId = Number(req.params.messageId);
  const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim() : '';
  if (!Number.isInteger(messageId)) return res.status(400).json({ error: 'Invalid message id' });
  if (!ALLOWED_REACTIONS.has(emoji)) return res.status(400).json({ error: 'Unsupported reaction emoji' });

  const message = db.prepare('SELECT id, sender_id, recipient_id FROM chat_messages WHERE id = ?').get(messageId);
  if (!message) return res.status(404).json({ error: 'Message not found' });
  if (message.sender_id !== req.user.id && message.recipient_id !== req.user.id) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const existing = db.prepare(`
    SELECT id FROM chat_message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?
  `).get(messageId, req.user.id, emoji);

  if (existing) {
    db.prepare('DELETE FROM chat_message_reactions WHERE id = ?').run(existing.id);
  } else {
    db.prepare('INSERT INTO chat_message_reactions (message_id, user_id, emoji) VALUES (?, ?, ?)')
      .run(messageId, req.user.id, emoji);
  }

  const reactions = getMessageReactions([messageId], req.user.id).get(messageId) || [];
  res.json({ messageId, reactions });
});

module.exports = router;
