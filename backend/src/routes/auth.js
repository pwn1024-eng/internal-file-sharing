const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { JWT_SECRET, JWT_EXPIRES } = require('../config');
const { auth } = require('../middleware/auth');
const { audit } = require('../services/audit');
const crypto = require('crypto');

const router = express.Router();

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  return (forwarded ? String(forwarded).split(',')[0].trim() : req.ip || req.socket.remoteAddress || 'unknown');
}

function deviceName(userAgent = '') {
  const browser = /Edg\//.test(userAgent) ? 'Edge' : /Chrome\//.test(userAgent) ? 'Chrome' : /Firefox\//.test(userAgent) ? 'Firefox' : /Safari\//.test(userAgent) ? 'Safari' : 'Browser';
  const os = /Windows/.test(userAgent) ? 'Windows' : /Android/.test(userAgent) ? 'Android' : /iPhone|iPad/.test(userAgent) ? 'iOS' : /Mac OS/.test(userAgent) ? 'macOS' : /Linux/.test(userAgent) ? 'Linux' : 'Unknown OS';
  return `${browser} on ${os}`;
}

// Public: teams list for the signup dropdown
router.get('/teams', (req, res) => {
  res.json(db.prepare('SELECT id, name FROM teams ORDER BY name').all());
});

router.post('/signup', (req, res) => {
  const { username, email, password, teamId } = req.body || {};
  if (!username || !email || !password) {
    return res.status(400).json({ error: 'Username, email and password are required' });
  }
  if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
    return res.status(400).json({ error: 'Username must be 3-32 characters (letters, numbers, . _ -)' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }
  const exists = db.prepare('SELECT 1 FROM users WHERE username = ? OR email = ?').get(username, email);
  if (exists) return res.status(409).json({ error: 'Username or email already in use' });

  const hash = bcrypt.hashSync(password, 12);
  // Everyone starts as a pending intern. Admin approves and assigns the real role.
  const info = db
    .prepare(`INSERT INTO users (username, email, password_hash, role, team_id, status)
              VALUES (?,?,?,?,?,'pending')`)
    .run(username, email, hash, 'intern', teamId || null);

  audit(info.lastInsertRowid, 'signup', username);
  res.status(201).json({ message: 'Account created. Please wait for an admin to approve it.' });
});

router.post('/login', (req, res) => {
  const username = (req.body?.username || '').trim();
  const password = req.body?.password || '';

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  const user = db
    .prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)')
    .get(username, username);

  if (!user) {
    console.warn(`[AUTH] Login failed: user '${username}' not found in database`);
    return res.status(401).json({ error: 'Invalid username or password' });
  }

  if (!bcrypt.compareSync(password, user.password_hash)) {
    console.warn(`[AUTH] Login failed: incorrect password for user '${username}'`);
    return res.status(401).json({ error: 'Invalid username or password' });
  }

  if (user.status === 'pending') {
    return res.status(403).json({ error: 'Your account is awaiting admin approval' });
  }
  if (user.status === 'disabled') {
    return res.status(403).json({ error: 'Your account is disabled' });
  }

  const ipAddress = clientIp(req);
  const device = deviceName(req.get('user-agent') || '');
  let replacedSession = null;
  const sessionId = crypto.randomUUID();
  if (user.role === 'super_admin') {
    const previous = db.prepare(`SELECT s.device, s.ip_address, s.created_at, u.username
                                 FROM auth_sessions s
                                 JOIN users u ON u.id = s.user_id
                                 WHERE u.role = 'super_admin' AND s.revoked_at IS NULL
                                 ORDER BY s.created_at DESC LIMIT 1`).get();
    if (previous) {
      replacedSession = { username: previous.username, device: previous.device || 'Unknown device', ip: previous.ip_address || 'Unknown IP', loggedInAt: previous.created_at };
      db.prepare(`UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP, revoked_by_ip = ?, revoked_by_device = ?
                  WHERE revoked_at IS NULL AND user_id IN
                    (SELECT id FROM users WHERE role = 'super_admin')`).run(ipAddress, device);
    }
    db.prepare(`INSERT INTO auth_sessions (id, user_id, ip_address, user_agent, device) VALUES (?,?,?,?,?)`)
      .run(sessionId, user.id, ipAddress, req.get('user-agent') || '', device);
  }
  const token = jwt.sign({ id: user.id, sid: sessionId }, JWT_SECRET, { expiresIn: JWT_EXPIRES });
  audit(user.id, 'login', `${device} · ${ipAddress}`);
  console.log(`[AUTH] User '${user.username}' (role: ${user.role}) logged in successfully`);
  res.json({
    token,
    replacedSession,
    login: { device, ip: ipAddress },
    user: { id: user.id, username: user.username, email: user.email, role: user.role, team_id: user.team_id },
  });
});

router.get('/me', auth, (req, res) => res.json(req.user));

module.exports = router;

