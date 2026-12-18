const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');

const router = express.Router();
router.use(auth);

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
  res.json(db.prepare(`
    SELECT m.id, m.body, m.created_at, u.username AS sender
    FROM chat_messages m JOIN users u ON u.id = m.sender_id
    WHERE m.recipient_id = ? AND m.id > ?
    ORDER BY m.id ASC LIMIT 50
  `).all(req.user.id, after));
});

router.get('/conversations', (req, res) => {
  res.json(db.prepare(`
    SELECT u.id, u.username, u.role, t.name AS team_name,
      (SELECT body FROM chat_messages m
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

router.get('/:userId/messages', (req, res) => {
  const recipientId = Number(req.params.userId);
  if (!Number.isInteger(recipientId) || recipientId === req.user.id) {
    return res.status(400).json({ error: 'Invalid chat recipient' });
  }
  const target = db.prepare("SELECT id, username, role, team_id FROM users WHERE id = ? AND status = 'active'").get(recipientId);
  if (!target) return res.status(404).json({ error: 'User not found' });

  const messages = db.prepare(`
    SELECT id, sender_id, recipient_id, body, created_at, read_at
    FROM chat_messages
    WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
    ORDER BY id ASC LIMIT 200
  `).all(req.user.id, recipientId, recipientId, req.user.id);
  db.prepare('UPDATE chat_messages SET read_at = CURRENT_TIMESTAMP WHERE sender_id = ? AND recipient_id = ? AND read_at IS NULL')
    .run(recipientId, req.user.id);
  res.json({ user: target, messages });
});

router.post('/:userId/messages', (req, res) => {
  const recipientId = Number(req.params.userId);
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (!Number.isInteger(recipientId) || recipientId === req.user.id) {
    return res.status(400).json({ error: 'Invalid chat recipient' });
  }
  if (!body || body.length > 2000) return res.status(400).json({ error: 'Message must be 1-2000 characters' });
  const target = db.prepare("SELECT id FROM users WHERE id = ? AND status = 'active'").get(recipientId);
  if (!target) return res.status(404).json({ error: 'User not found' });
  const result = db.prepare('INSERT INTO chat_messages (sender_id, recipient_id, body) VALUES (?, ?, ?)')
    .run(req.user.id, recipientId, body);
  res.status(201).json(db.prepare('SELECT id, sender_id, recipient_id, body, created_at, read_at FROM chat_messages WHERE id = ?').get(result.lastInsertRowid));
});

module.exports = router;
