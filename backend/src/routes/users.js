const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const { audit } = require('../services/audit');
const { getUserStorageLimitBytes } = require('../services/settings');

const router = express.Router();
router.use(auth);

router.get('/me/storage', (req, res) => {
  const { size } = db.prepare('SELECT COALESCE(SUM(size), 0) AS size FROM files WHERE uploaded_by = ?')
    .get(req.user.id);
  res.json({ usedBytes: size, limitBytes: getUserStorageLimitBytes(req.user.id) });
});

router.get('/shareable', requireRole('admin', 'super_admin', 'reporting_manager', 'team_lead'), (req, res) => {
  if (['admin', 'super_admin'].includes(req.user.role)) {
    return res.json(
      db.prepare(`SELECT u.id, u.username, u.role, u.team_id, t.name AS team_name
                  FROM users u LEFT JOIN teams t ON t.id = u.team_id
                  WHERE u.status = 'active' ORDER BY t.name, u.username`).all()
    );
  }

  const roles = req.user.role === 'team_lead'
    ? ['senior', 'junior', 'intern']
    : ['team_lead', 'senior', 'junior', 'intern'];
  const placeholders = roles.map(() => '?').join(',');
  const crossTeam = require('../services/settings').isCrossTeamSharingEnabled();
  const teamClause = crossTeam ? '' : 'AND u.team_id = ?';
  const params = crossTeam ? roles : [req.user.team_id, ...roles];

  res.json(
    db.prepare(`SELECT u.id, u.username, u.role, u.team_id, t.name AS team_name
                FROM users u LEFT JOIN teams t ON t.id = u.team_id
                WHERE u.status = 'active' ${teamClause}
                  AND u.role IN (${placeholders})
                ORDER BY t.name, u.username`).all(...params)
  );
});

// Admin or Reporting Manager: list users
router.get('/', requireRole('admin', 'super_admin', 'reporting_manager'), (req, res) => {
  if (['admin', 'super_admin'].includes(req.user.role)) {
    res.json(
      db
        .prepare(`
        SELECT u.id, u.username, u.email, u.role, u.status, u.team_id, u.storage_limit_bytes,
               COALESCE((SELECT SUM(f.size) FROM files f WHERE f.uploaded_by = u.id), 0) AS storage_used_bytes,
               t.name AS team_name, u.created_at
        FROM users u LEFT JOIN teams t ON t.id = u.team_id
        ORDER BY u.created_at DESC`)
        .all()
    );
  } else {
    // reporting_manager: only their own group's users
    res.json(
      db
        .prepare(`
        SELECT u.id, u.username, u.email, u.role, u.status, u.team_id, u.storage_limit_bytes,
               COALESCE((SELECT SUM(f.size) FROM files f WHERE f.uploaded_by = u.id), 0) AS storage_used_bytes,
               t.name AS team_name, u.created_at
        FROM users u LEFT JOIN teams t ON t.id = u.team_id
        WHERE u.team_id = ?
        ORDER BY u.created_at DESC`)
        .all(req.user.team_id)
    );
  }
});

// Admin, Reporting Manager, Team Lead: shareable members of a team
router.get('/team/:teamId', requireRole('admin', 'super_admin', 'reporting_manager', 'team_lead'), (req, res) => {
  const teamId = Number(req.params.teamId);
  if (['reporting_manager', 'team_lead'].includes(req.user.role) && req.user.team_id !== teamId) {
    return res.status(403).json({ error: 'Not your team' });
  }

  // Reporting manager can grant to team_lead, senior, junior, intern
  // Team lead can grant to senior, junior, intern
  const roles = req.user.role === 'team_lead'
    ? ['senior', 'junior', 'intern']
    : ['team_lead', 'senior', 'junior', 'intern'];

  const placeholders = roles.map(() => '?').join(',');
  res.json(
    db
      .prepare(`SELECT id, username, role FROM users
                WHERE team_id = ? AND status = 'active'
                  AND role IN (${placeholders})
                ORDER BY username`)
      .all(teamId, ...roles)
  );
});

router.patch('/:id/password', requireRole('admin', 'super_admin'), (req, res) => {
  const id = Number(req.params.id);
  const password = req.body?.password;
  if (typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }

  const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(id);
  if (!target) return res.status(404).json({ error: 'User not found' });

  const passwordHash = bcrypt.hashSync(password, 12);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, target.id);
  audit(req.user.id, 'user.password_reset', target.username);
  res.json({ ok: true });
});

// Admin or Reporting Manager: approve, change role/team, disable
router.patch('/:id', requireRole('admin', 'super_admin', 'reporting_manager'), (req, res) => {
  const id = Number(req.params.id);
  const { role, team_id, status, storage_limit_bytes } = req.body || {};
  const managerAssignableRoles = ['team_lead', 'senior', 'junior', 'intern'];
  const statuses = ['pending', 'active', 'disabled'];

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  if (id === req.user.id && (role !== undefined || status !== undefined)) {
    return res.status(400).json({ error: 'You cannot change your own role or status' });
  }

  if (role && !['admin', 'super_admin', 'infra'].includes(role) &&
      !db.prepare('SELECT 1 FROM role_policies WHERE role = ?').get(role)) {
    return res.status(400).json({ error: 'Invalid role' });
  }
  if (role === 'super_admin' && req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'Only a super admin can assign the super admin role' });
  }
  if (status && !statuses.includes(status)) return res.status(400).json({ error: 'Invalid status' });
  if (!['admin', 'super_admin'].includes(req.user.role) && storage_limit_bytes !== undefined) {
    return res.status(403).json({ error: 'Only admins can set storage limits' });
  }
  if (storage_limit_bytes !== undefined && storage_limit_bytes !== null &&
      (!Number.isSafeInteger(storage_limit_bytes) || storage_limit_bytes < 0)) {
    return res.status(400).json({ error: 'Invalid storage limit' });
  }

  // Reporting Manager restrictions: only their own team, cannot assign admin/infra/reporting_manager
  if (req.user.role === 'reporting_manager') {
    if (user.team_id !== req.user.team_id) {
      return res.status(403).json({ error: 'You can only manage members of your own group' });
    }
    if (team_id !== undefined && team_id !== req.user.team_id) {
      return res.status(403).json({ error: 'You cannot move members to another team' });
    }
    if (role && !managerAssignableRoles.includes(role)) {
      return res.status(403).json({ error: 'You can only assign team_lead, senior, junior, or intern roles' });
    }
  }

  db.prepare('UPDATE users SET role = ?, team_id = ?, storage_limit_bytes = ?, status = ? WHERE id = ?').run(
    role ?? user.role,
    team_id === undefined ? user.team_id : team_id,
    storage_limit_bytes === undefined ? user.storage_limit_bytes : storage_limit_bytes,
    status ?? user.status,
    id
  );

  audit(req.user.id, 'user.update', `${user.username}: ${JSON.stringify({ role, team_id, status, storage_limit_bytes })}`);
  res.json({ ok: true });
});

module.exports = router;
