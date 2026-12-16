const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const fs = require('fs');
const bcrypt = require('bcryptjs');
const db = require('./db');
const { absPath, slugify } = require('./utils/fsSafe');

const {
  ADMIN_USERNAME = 'admin',
  ADMIN_EMAIL = 'admin@company.local',
  ADMIN_PASSWORD,
  SUPER_ADMIN_USERNAME = 'superadmin',
  SUPER_ADMIN_EMAIL = 'superadmin@company.local',
  SUPER_ADMIN_PASSWORD,
} = process.env;

if (!ADMIN_PASSWORD) {
  throw new Error('ADMIN_PASSWORD must be set before initializing the admin account.');
}
if (!SUPER_ADMIN_PASSWORD) {
  throw new Error('SUPER_ADMIN_PASSWORD must be set before initializing the super admin account.');
}

const existingAdmin = db.prepare('SELECT id, username, email FROM users WHERE LOWER(username) = LOWER(?)').get(ADMIN_USERNAME);
if (!existingAdmin) {
  db.prepare(`INSERT INTO users (username, email, password_hash, role, status) VALUES (?,?,?,?, 'active')`)
    .run(ADMIN_USERNAME, ADMIN_EMAIL, bcrypt.hashSync(ADMIN_PASSWORD, 12), 'admin');
  console.log(`Admin created: ${ADMIN_USERNAME}`);
} else {
  db.prepare(`UPDATE users SET password_hash = ?, email = ?, status = 'active', role = 'admin' WHERE id = ?`)
    .run(bcrypt.hashSync(ADMIN_PASSWORD, 12), ADMIN_EMAIL, existingAdmin.id);
  console.log(`Admin password updated to match .env: ${existingAdmin.username}`);
}

const existingSuperAdmin = db.prepare('SELECT id, username FROM users WHERE LOWER(username) = LOWER(?)').get(SUPER_ADMIN_USERNAME);
if (!existingSuperAdmin) {
  db.prepare(`INSERT INTO users (username, email, password_hash, role, status) VALUES (?,?,?,?, 'active')`)
    .run(SUPER_ADMIN_USERNAME, SUPER_ADMIN_EMAIL, bcrypt.hashSync(SUPER_ADMIN_PASSWORD, 12), 'super_admin');
  console.log(`Super admin created: ${SUPER_ADMIN_USERNAME}`);
} else {
  db.prepare(`UPDATE users SET password_hash = ?, email = ?, status = 'active', role = 'super_admin' WHERE id = ?`)
    .run(bcrypt.hashSync(SUPER_ADMIN_PASSWORD, 12), SUPER_ADMIN_EMAIL, existingSuperAdmin.id);
  console.log(`Super admin password updated to match .env: ${existingSuperAdmin.username}`);
}

// Preserve the existing Engineering group's data while updating its displayed name.
const engineering = db.prepare("SELECT id FROM teams WHERE LOWER(name) = 'engineering'").get();
const hr = db.prepare("SELECT id FROM teams WHERE LOWER(name) = 'hr'").get();
if (engineering && !hr) {
  const renameEngineering = db.transaction(() => {
    db.prepare('UPDATE teams SET name = ? WHERE id = ?').run('HR', engineering.id);
    db.prepare('UPDATE folders SET name = ? WHERE team_id = ? AND parent_id IS NULL').run('HR', engineering.id);
  });
  renameEngineering();
}

// Starter teams (edit freely, or create them later from the Admin page)
for (const name of ['HR', 'Infra', 'Design']) {
  const slug = slugify(name);
  if (db.prepare('SELECT 1 FROM teams WHERE slug = ? OR LOWER(name) = LOWER(?)').get(slug, name)) continue;
  const t = db.prepare('INSERT INTO teams (name, slug) VALUES (?, ?)').run(name, slug);
  db.prepare('INSERT INTO folders (name, parent_id, team_id, disk_path) VALUES (?, NULL, ?, ?)')
    .run(name, t.lastInsertRowid, slug);
  fs.mkdirSync(absPath(slug), { recursive: true });
  console.log(`Team created: ${name}`);
}
