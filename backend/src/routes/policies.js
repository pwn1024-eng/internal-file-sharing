const express = require('express');
const db = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const { audit } = require('../services/audit');

const router = express.Router();
router.use(auth);

router.get('/', (req, res) => res.json(db.prepare('SELECT role, max_access FROM role_policies').all()));

router.put('/:role', requireRole('admin'), (req, res) => {
  const { role } = req.params;
  const { max_access } = req.body || {};
  const allowedRoles = ['reporting_manager', 'team_lead', 'senior', 'junior', 'intern'];
  if (!allowedRoles.includes(role)) return res.status(400).json({ error: 'Invalid role' });
  if (!['read', 'read_write'].includes(max_access)) return res.status(400).json({ error: 'Invalid access level' });

  db.prepare(`INSERT INTO role_policies (role, max_access) VALUES (?, ?)
              ON CONFLICT(role) DO UPDATE SET max_access = excluded.max_access`).run(role, max_access);
  audit(req.user.id, 'policy.update', `${role} -> ${max_access}`);
  res.json({ ok: true });
});

module.exports = router;
