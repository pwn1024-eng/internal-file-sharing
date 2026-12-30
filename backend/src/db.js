const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const { DB_PATH, STORAGE_ROOT } = require('./config');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(STORAGE_ROOT, { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// 1. Initial table creation
db.exec(`
CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'intern',
  team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  storage_limit_bytes INTEGER,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','active','disabled')),
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  parent_id INTEGER REFERENCES folders(id) ON DELETE CASCADE,
  team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,
  disk_path TEXT NOT NULL UNIQUE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  size INTEGER NOT NULL,
  mime TEXT,
  encrypted INTEGER NOT NULL DEFAULT 0,
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS folder_permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access TEXT NOT NULL CHECK (access IN ('read','read_write')),
  granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (folder_id, user_id)
);

CREATE TABLE IF NOT EXISTS file_permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access TEXT NOT NULL CHECK (access IN ('read','read_write','none')),
  granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (file_id, user_id)
);

CREATE TABLE IF NOT EXISTS role_policies (
  role TEXT PRIMARY KEY,
  max_access TEXT NOT NULL CHECK (max_access IN ('read','read_write'))
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip_address TEXT,
  user_agent TEXT,
  device TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT DEFAULT CURRENT_TIMESTAMP,
  revoked_at TEXT,
  revoked_by_ip TEXT,
  revoked_by_device TEXT
);

CREATE TABLE IF NOT EXISTS share_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK (item_type IN ('file','folder')),
  item_name TEXT NOT NULL,
  shared_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  read_at TEXT
);

CREATE TABLE IF NOT EXISTS chat_message_reactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (message_id, user_id, emoji)
);

CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id);
CREATE INDEX IF NOT EXISTS idx_folders_disk_path ON folders(disk_path);
CREATE INDEX IF NOT EXISTS idx_files_folder ON files(folder_id);
CREATE INDEX IF NOT EXISTS idx_files_uploaded_by ON files(uploaded_by);
CREATE INDEX IF NOT EXISTS idx_perm_user ON folder_permissions(user_id);
CREATE INDEX IF NOT EXISTS idx_perm_folder_user ON folder_permissions(folder_id, user_id);
CREATE INDEX IF NOT EXISTS idx_file_perm_user ON file_permissions(user_id);
CREATE INDEX IF NOT EXISTS idx_file_perm_file ON file_permissions(file_id);
CREATE INDEX IF NOT EXISTS idx_file_perm_file_user ON file_permissions(file_id, user_id);
CREATE INDEX IF NOT EXISTS idx_share_notifications_user ON share_notifications(user_id, id);
CREATE INDEX IF NOT EXISTS idx_chat_messages_pair ON chat_messages(sender_id, recipient_id, id);
CREATE INDEX IF NOT EXISTS idx_chat_messages_recipient ON chat_messages(recipient_id, read_at, id);
CREATE INDEX IF NOT EXISTS idx_chat_reactions_message ON chat_message_reactions(message_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id, revoked_at);
`);

// 2. Schema migrations for existing databases
try {
  const usersSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get()?.sql || '';
  const userColumns = db.prepare("PRAGMA table_info(users)").all();
  const hasStorageLimit = userColumns.some((column) => column.name === 'storage_limit_bytes');
  if (!hasStorageLimit) {
    db.exec('ALTER TABLE users ADD COLUMN storage_limit_bytes INTEGER');
  }
  if (!db.prepare('PRAGMA table_info(files)').all().some((column) => column.name === 'encrypted')) {
    db.exec('ALTER TABLE files ADD COLUMN encrypted INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(folders)').all().some((column) => column.name === 'last_used_at')) {
    db.exec('ALTER TABLE folders ADD COLUMN last_used_at TEXT');
  }
  if (!db.prepare('PRAGMA table_info(files)').all().some((column) => column.name === 'last_used_at')) {
    db.exec('ALTER TABLE files ADD COLUMN last_used_at TEXT');
  }
  const chatColumns = db.prepare('PRAGMA table_info(chat_messages)').all();
  if (!chatColumns.some((column) => column.name === 'image_path')) {
    db.exec('ALTER TABLE chat_messages ADD COLUMN image_name TEXT');
    db.exec('ALTER TABLE chat_messages ADD COLUMN image_path TEXT');
    db.exec('ALTER TABLE chat_messages ADD COLUMN image_mime TEXT');
    db.exec('ALTER TABLE chat_messages ADD COLUMN image_size INTEGER NOT NULL DEFAULT 0');
  }
  if (usersSql.includes('CHECK (role IN')) {
    db.pragma('foreign_keys = OFF');
    db.exec(`
      CREATE TABLE users_migrated (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'intern',
        team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
        storage_limit_bytes INTEGER,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending','active','disabled')),
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO users_migrated (id, username, email, password_hash, role, team_id, storage_limit_bytes, status, created_at)
        SELECT id, username, email, password_hash, role, team_id,
               ${hasStorageLimit ? 'storage_limit_bytes' : 'NULL'}, status, created_at FROM users;
      DROP TABLE users;
      ALTER TABLE users_migrated RENAME TO users;
    `);
    db.pragma('foreign_keys = ON');
  }
} catch (err) {
  console.error('Users table migration note:', err.message);
}

try {
  const policiesSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='role_policies'").get()?.sql || '';
  if (policiesSql.includes('CHECK (role IN')) {
    db.pragma('foreign_keys = OFF');
    db.exec(`
      CREATE TABLE role_policies_migrated (
        role TEXT PRIMARY KEY,
        max_access TEXT NOT NULL CHECK (max_access IN ('read','read_write'))
      );
      INSERT OR IGNORE INTO role_policies_migrated SELECT * FROM role_policies;
      DROP TABLE role_policies;
      ALTER TABLE role_policies_migrated RENAME TO role_policies;
    `);
    db.pragma('foreign_keys = ON');
  }
} catch (err) {
  console.error('Role policies migration note:', err.message);
}

// 3. Default policy seeds
db.exec(`
INSERT OR IGNORE INTO role_policies (role, max_access) VALUES
  ('reporting_manager','read_write'),
  ('team_lead','read_write'),
  ('senior','read_write'),
  ('junior','read'),
  ('intern','read');

INSERT OR IGNORE INTO app_settings (key, value) VALUES
  ('cross_team_sharing_enabled','true'),
  ('group_wide_access_enabled','true'),
  ('user_storage_limit_bytes','1073741824');
`);

module.exports = db;
