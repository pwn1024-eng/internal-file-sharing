const db = require('../db');

function audit(userId, action, detail = '') {
  db.prepare('INSERT INTO audit_logs (user_id, action, detail) VALUES (?,?,?)')
    .run(userId || null, action, String(detail).slice(0, 500));
}

module.exports = { audit };

