const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');

const router = express.Router();
router.use(auth);

router.get('/shares/cursor', (req, res) => {
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) AS cursor FROM share_notifications WHERE user_id = ?')
    .get(req.user.id);
  res.json({ cursor: row.cursor });
});

router.get('/shares', (req, res) => {
  const after = req.query.after === undefined ? 0 : Number(req.query.after);
  if (!Number.isSafeInteger(after) || after < 0) {
    return res.status(400).json({ error: 'Invalid notification cursor' });
  }

  const notifications = db.prepare(`
    SELECT n.id, n.item_type, n.item_name, n.created_at, u.username AS shared_by
    FROM share_notifications n
    LEFT JOIN users u ON u.id = n.shared_by
    WHERE n.user_id = ? AND n.id > ?
    ORDER BY n.id
    LIMIT 50
  `).all(req.user.id, after);

  res.json(notifications);
});

module.exports = router;
