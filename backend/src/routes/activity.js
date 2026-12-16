const express = require('express');
const db = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const { audit } = require('../services/audit');

const router = express.Router();
router.use(auth);

// Get activity logs
router.get('/', requireRole('admin', 'super_admin', 'reporting_manager'), (req, res) => {
  const { search, action, limit = 200 } = req.query;
  const maxLimit = Math.min(Math.max(Number(limit) || 200, 1), 1000);

  let query = '';
  let params = [];

  if (['admin', 'super_admin'].includes(req.user.role)) {
    query = `
      SELECT a.id, a.user_id, COALESCE(u.username, 'System / Deleted') AS username,
             u.role, t.name AS team_name, a.action, a.detail, a.created_at
      FROM audit_logs a
      LEFT JOIN users u ON u.id = a.user_id
      LEFT JOIN teams t ON t.id = u.team_id
      WHERE 1=1
    `;
  } else {
    // Reporting Manager: only activities for members of their team
    query = `
      SELECT a.id, a.user_id, u.username, u.role, t.name AS team_name, a.action, a.detail, a.created_at
      FROM audit_logs a
      JOIN users u ON u.id = a.user_id
      LEFT JOIN teams t ON t.id = u.team_id
      WHERE u.team_id = ?
    `;
    params.push(req.user.team_id);
  }

  if (action && action.trim()) {
    query += ' AND a.action = ?';
    params.push(action.trim());
  }

  if (search && search.trim()) {
    query += ' AND (a.detail LIKE ? OR u.username LIKE ? OR a.action LIKE ?)';
    const term = `%${search.trim()}%`;
    params.push(term, term, term);
  }

  query += ' ORDER BY a.created_at DESC LIMIT ?';
  params.push(maxLimit);

  const logs = db.prepare(query).all(...params);
  res.json(logs);
});

// Admin can delete a specific activity log
router.delete('/:id', requireRole('admin', 'super_admin'), (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM audit_logs WHERE id = ?').run(id);
  res.json({ ok: true });
});

// Admin can clear all activity logs
router.post('/clear', requireRole('admin', 'super_admin'), (req, res) => {
  db.prepare('DELETE FROM audit_logs').run();
  audit(req.user.id, 'activity.clear', 'Admin cleared all activity logs');
  res.json({ ok: true });
});

module.exports = router;

