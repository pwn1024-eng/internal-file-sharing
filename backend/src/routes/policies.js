const express = require('express');
const db = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const { audit } = require('../services/audit');

const router = express.Router();
router.use(auth);

router.get('/', (req, res) => res.json(db.prepare('SELECT role, max_access FROM role_policies').all()));

router.post('/', requireRole('admin', 'super_admin'), (req, res) => {
  const { role, max_access } = req.body || {};
  if (typeof role !== 'string' || !/^[a-z][a-z0-9_]{1,39}$/.test(role)) {
    return res.status(400).json({ error: 'Role names must use 2 to 40 lowercase letters, numbers, or underscores' });
  }
  if (['admin', 'super_admin', 'infra'].includes(role)) {
    return res.status(400).json({ error: 'This role name is reserved' });
  }
  if (!['read', 'read_write'].includes(max_access)) {
    return res.status(400).json({ error: 'Invalid access level' });
  }
  if (db.prepare('SELECT 1 FROM users WHERE role = ? UNION SELECT 1 FROM role_policies WHERE role = ?').get(role, role)) {
    return res.status(409).json({ error: 'Role already exists' });
  }

  db.prepare('INSERT INTO role_policies (role, max_access) VALUES (?, ?)').run(role, max_access);
  audit(req.user.id, 'role.create', `${role} -> ${max_access}`);
  res.status(201).json({ role, max_access });
});

router.put('/:role', requireRole('admin', 'super_admin'), (req, res) => {
  const { role } = req.params;
  const { max_access } = req.body || {};
  if (!db.prepare('SELECT 1 FROM role_policies WHERE role = ?').get(role)) {
    return res.status(404).json({ error: 'Role not found' });
  }
  if (!['read', 'read_write'].includes(max_access)) return res.status(400).json({ error: 'Invalid access level' });

  db.prepare('UPDATE role_policies SET max_access = ? WHERE role = ?').run(max_access, role);
  audit(req.user.id, 'policy.update', `${role} -> ${max_access}`);
  res.json({ ok: true });
});

module.exports = router;
