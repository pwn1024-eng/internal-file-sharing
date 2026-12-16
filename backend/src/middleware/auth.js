const jwt = require('jsonwebtoken');
const db = require('../db');
const { JWT_SECRET } = require('../config');

// Re-reads the user on every request so role/status changes apply immediately.
function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication required' });

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db
      .prepare('SELECT id, username, email, role, team_id, status FROM users WHERE id = ?')
      .get(payload.id);
    if (!user || user.status !== 'active') {
      return res.status(401).json({ error: 'Account inactive or not found' });
    }
    if (user.role === 'super_admin') {
      const session = db.prepare('SELECT * FROM auth_sessions WHERE id = ? AND user_id = ?').get(payload.sid, user.id);
      if (!session || session.revoked_at) {
        const detail = session?.revoked_at
          ? `This super admin session was replaced by a login from ${session.revoked_by_device || 'another device'} (${session.revoked_by_ip || 'unknown IP'}).`
          : 'This super admin session is no longer valid.';
        return res.status(401).json({ error: detail, code: 'SUPER_ADMIN_SESSION_REPLACED' });
      }
      db.prepare('UPDATE auth_sessions SET last_seen_at = CURRENT_TIMESTAMP WHERE id = ?').run(session.id);
    }
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role)
    ? next()
    : res.status(403).json({ error: 'You do not have permission to do that' });

module.exports = { auth, requireRole };

