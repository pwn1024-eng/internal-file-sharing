# Internal File Share (LAN File Sharing Portal)

An internal-network file sharing application with signup/login, team-based groups, role-based access control (RBAC), and files/folders stored on the server's local disk.

| Layer    | Technology                                   |
|----------|----------------------------------------------|
| Frontend | React (Vite), React Router, Axios            |
| Backend  | Node.js, Express                             |
| Database | SQLite (`better-sqlite3`)                    |
| Storage  | Real folders/files on the server's local disk |

---

## 1. Features

- Signup and login (JWT auth, bcrypt password hashing)
- New signups are **pending** until an admin approves them and assigns a role and team
- Teams (groups), each with its own root folder on disk
- HR is included as a starter group; existing Engineering data is retained when the starter group is renamed
- Create folders; upload multiple files or a folder tree; move, rename, delete, and inspect file/folder details
- Selected-file actions are grouped near the File Browser heading to keep the file list compact
- Download one selected file in its original format or download multiple selected files together as a ZIP
- Files shared without their containing folder appear as individual files; read & write grants allow file actions and download
- The browser notifies signed-in users about new file and folder shares while the app is open; allow browser notifications to receive system alerts, otherwise an in-app alert is shown
- Files and folders show their last-used time (successful downloads for files; opening a folder for folders); items without a recorded access show “Not used yet”
- A compact storage meter changes from green to amber at 75% usage and red at 90%
- Compress selected files or folders into an encrypted ZIP file and extract ZIP archives into a new folder
- AES-256-GCM encryption for newly uploaded file contents, with authenticated decryption on download
- Upload files up to 10 GiB each (subject to the user's storage quota and available disk space)
- Role-based access (see the matrix below)
- Team leads grant folder access to seniors, juniors and interns; admins can enable cross-team sharing
- Admins can add custom roles, assign them to users, and control each role's maximum access level (read-only or read & write)
- Admins can reset a user's password by setting and confirming a new password
- Light and dark themes with a purple, violet, and orange color palette
- Admin-configurable per-user storage quota (default: 1 GiB)
- Folders and files are saved on disk under `backend/storage/`
- Audit log of key actions

## 2. Roles and Access Matrix

| Role        | Scope of access                                                        | Can grant access to others            | Access level                       |
|-------------|------------------------------------------------------------------------|---------------------------------------|------------------------------------|
| `admin`     | All teams, all folders, all files, user management, policies           | Anyone, any folder                    | Always read & write                |
| `infra`     | All teams, all folders, all files (same file access as admin)          | No (no user management)               | Always read & write                |
| `reporting_manager` | Full access within their own team; user management for their group | Team leads, seniors, juniors, interns in their group | Always read & write in own team |
| `team_lead` | Complete access to their own team's folder tree; can access shared folders/files | Seniors, juniors, interns; cross-team sharing when enabled | Always read & write in own team |
| `senior`    | Only folders explicitly granted                                        | No                                    | Granted level, capped by role policy |
| `junior`    | Only folders explicitly granted                                        | No                                    | Granted level, capped by role policy |
| `intern`    | Only folders explicitly granted                                        | No                                    | Granted level, capped by role policy |

**Role policy (admin-controlled):** `reporting_manager`, `team_lead`, `senior`, `junior`, and `intern` each have a maximum access level (`read` or `read_write`). Defaults: reporting manager, team lead, and senior = `read_write`; junior and intern = `read`. Grant requests are checked against the recipient's cap, and effective access is re-checked on every request.

Admins can add custom roles from **Administration → Roles & Permissions** and set their access ceiling there. Existing built-in roles are preserved.

**Permission inheritance:** a grant on a folder applies to all its sub-folders and files.

Users with read & write access can rename files; only admins can rename non-root folders. Team root folders remain fixed to their team.

### File encryption

New uploads are encrypted at rest using AES-256-GCM with a unique random IV and an authentication tag per file. Existing files remain unchanged and downloadable; the database tracks which files are encrypted. Downloads of encrypted files are authenticated before plaintext is sent.

Encryption protects file contents; filenames and other file metadata remain visible to the application and in its database/storage paths.

Set `FILE_ENCRYPTION_KEY` to a securely generated 32-byte key encoded as 64 hexadecimal characters, for example with `openssl rand -hex 32`. Supply it through the deployment secret manager or `backend/.env`; do not commit it. The same key must be retained for as long as encrypted files are needed. Back it up separately from the database and storage volume: losing or changing the key makes those files permanently unreadable. Uploads return an explicit error if the key is missing or malformed.

Admins can manage cross-team sharing and the per-user storage quota in the **System Settings** tab. Cross-team sharing is enabled by default. The default quota is 1 GiB (1,073,741,824 bytes) per user and counts all files uploaded by that user, including files stored in folders shared by other teams.

---

## 3. Prerequisites

- Node.js 20, 22, 23, 24, 25, or 26 and npm (Node 24 LTS recommended)
- A Windows/Linux/macOS machine on your internal network to act as the server
- Build tools for `better-sqlite3` are only needed if no prebuilt binary exists for your platform
- Docker Engine or Docker Desktop to run the bundled image

## 3.1 Run the complete app in Docker

The root `Dockerfile` builds the frontend and packages it with the Express backend
and Nginx into one image. Configure the initial admin account in
`backend/.env` (at minimum, set a strong `ADMIN_PASSWORD`), then build and start it:

```bash
docker compose up --build -d
```

Before starting the container, create the TLS files described in
[Internal HTTPS](#internal-https). Open the app at `https://192.168.0.12:100`.
Port `100` is HTTPS-only; the backend port is not published to the host. Compose
persists the SQLite database and uploaded files in the `fileshare_data` and
`fileshare_storage` volumes. The image excludes `backend/.env`; Compose loads it
at runtime, so secrets are not baked into the image.

To build the image for use without Compose:

```bash
docker build -t file-share:latest .
docker run -d --name file-share-app \
  -p 100:100 \
  -e ADMIN_PASSWORD="replace-with-a-strong-password" \
  -v fileshare_data:/app/backend/data \
  -v fileshare_storage:/app/backend/storage \
  -v "$PWD/certs:/etc/nginx/certs:ro" \
  file-share:latest
```

The bundled configuration permits files up to 10 GiB each and streams uploads
through Nginx. If you use another reverse proxy, configure its request-body limit
and upload timeouts to allow the file size and duration you need.

Set other backend options (such as `JWT_SECRET`, `FILE_ENCRYPTION_KEY`,
`ADMIN_USERNAME`, and `ADMIN_EMAIL`) with `-e NAME=value` as needed. Back up the
two Docker volumes to preserve the database and uploaded files, and back up the
encryption key separately.

### Internal HTTPS

The Docker Nginx proxy listens for HTTPS on port `100`; it cannot also serve
plain HTTP on that same port. For the example address `192.168.0.12`, the server
certificate must contain `IP:192.168.0.12` as a Subject Alternative Name (SAN).
You can also use an internal-only DNS name such as `fileshare.home.arpa`: create
an A record for it in your router or internal DNS, and include
`DNS:fileshare.home.arpa` in the certificate SAN. This does not require public
DDNS or exposing the server to the internet.

Use your organization's internal CA when available. The following creates a
small internal CA and a server certificate; run it in Bash with OpenSSL:

```bash
mkdir -p certs internal-ca

cat > internal-ca/ca.ext <<'EOF'
[v3_ca]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
EOF

openssl genrsa -out internal-ca/ca.key 4096
openssl req -x509 -new -key internal-ca/ca.key -sha256 -days 3650 \
  -out internal-ca/ca.crt -subj "/CN=Internal File Share CA" \
  -extfile internal-ca/ca.ext -extensions v3_ca

openssl genrsa -out certs/server.key 2048
openssl req -new -key certs/server.key -out certs/server.csr \
  -subj "/CN=192.168.0.12"
cat > certs/server.ext <<'EOF'
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = IP:192.168.0.12,DNS:fileshare.home.arpa
EOF
openssl x509 -req -in certs/server.csr \
  -CA internal-ca/ca.crt -CAkey internal-ca/ca.key -CAcreateserial \
  -out certs/server.crt -days 825 -sha256 -extfile certs/server.ext
```

Keep `internal-ca/ca.key` private and backed up; do not copy it to the server or
commit it. The container only needs `certs/server.crt` and `certs/server.key`.
Install `internal-ca/ca.crt` in the trusted root certificate store on every
client device (on Windows, import it under **Trusted Root Certification
Authorities**). If client PCs are domain-joined, an administrator can distribute
the CA certificate through Group Policy so users do not have to install it
manually. Then open TCP port `100` on the server firewall and run:

```bash
docker compose up --build -d
```

Browse to `https://192.168.0.12:100` or, after setting up internal DNS,
`https://fileshare.home.arpa:100`. The CA must be trusted by each client (manually
or through Group Policy); an untrusted self-signed certificate still produces
browser warnings and does not provide a secure browser context.

## 3.2 Install dependencies (local development)

From the project root, run:

```bash
npm install
```

The root npm workspaces install dependencies for both `frontend/` and `backend/`.
The root `package.json` explicitly allows the install scripts required by `better-sqlite3` and `esbuild` for npm versions that gate dependency scripts. Run `npm install` from the project root so npm applies this configuration.

---

## 4. Project Structure

```
internal-file-share/
├── README.md
├── backend/
│   ├── package.json
│   ├── .env
│   ├── data/                  # SQLite DB file (auto-created)
│   ├── storage/               # Uploaded files and folders live here (auto-created)
│   └── src/
│       ├── server.js
│       ├── config.js
│       ├── db.js
│       ├── seed.js
│       ├── middleware/
│       │   └── auth.js
│       ├── services/
│       │   ├── access.js
│       │   └── audit.js
│       ├── utils/
│       │   └── fsSafe.js
│       └── routes/
│           ├── auth.js
│           ├── users.js
│           ├── teams.js
│           ├── folders.js
│           ├── files.js
│           └── policies.js
└── frontend/
    ├── package.json
    ├── vite.config.js
    ├── index.html
    └── src/
        ├── main.jsx
        ├── App.jsx
        ├── api.js
        ├── AuthContext.jsx
        ├── styles.css
        └── pages/
            ├── Login.jsx
            ├── Signup.jsx
            ├── Browser.jsx
            └── Admin.jsx
```

Create it:

```bash
mkdir internal-file-share && cd internal-file-share
mkdir -p backend/src/{middleware,services,utils,routes} backend/data backend/storage
npm create vite@latest frontend -- --template react
```

---

## 5. Database Schema

Created automatically by `backend/src/db.js` on first start.

| Table               | Purpose                                                                 |
|---------------------|-------------------------------------------------------------------------|
| `teams`             | Groups (id, name, slug)                                                 |
| `users`             | Accounts (username, email, password_hash, role, team_id, status)        |
| `folders`           | Folder tree (parent_id, team_id, disk_path relative to storage root)    |
| `files`             | File records (folder_id, original_name, stored_name, size, uploader, encryption flag) |
| `folder_permissions`| Per-user grants on a folder (`read` or `read_write`)                    |
| `role_policies`     | Max access level per role, set by admin                                 |
| `app_settings`     | Admin-controlled cross-team sharing and per-user storage quota         |
| `audit_logs`        | Who did what and when                                                   |

---

## 6. Backend Setup

### 6.1 Initialize

```bash
cd backend
npm init -y
npm install express better-sqlite3 bcryptjs jsonwebtoken multer cors helmet express-rate-limit dotenv
npm install -D nodemon
```

Edit `backend/package.json` to include:

```json
{
  "name": "file-share-backend",
  "version": "1.0.0",
  "main": "src/server.js",
  "scripts": {
    "start": "node src/server.js",
    "dev": "nodemon src/server.js",
    "seed": "node src/seed.js"
  }
}
```

### 6.2 `backend/.env`

```env
PORT=4000
JWT_SECRET=replace-with-a-long-random-string
JWT_EXPIRES=8h
STORAGE_ROOT=./storage
DB_PATH=./data/app.db
MAX_FILE_MB=10240
# Comma-separated list of allowed frontend origins (dev server and your LAN address)
CLIENT_ORIGINS=http://localhost:5173,http://192.168.1.50:5173

# First admin account created by `npm run seed`
ADMIN_USERNAME=admin
ADMIN_EMAIL=admin@company.local
ADMIN_PASSWORD=replace-with-a-strong-password
```

> Generate a secret: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`

### 6.3 `backend/src/config.js`

```js
require('dotenv').config();
const path = require('path');

module.exports = {
  PORT: Number(process.env.PORT || 4000),
  JWT_SECRET: process.env.JWT_SECRET || 'dev-secret-change-me',
  JWT_EXPIRES: process.env.JWT_EXPIRES || '8h',
  STORAGE_ROOT: path.resolve(process.env.STORAGE_ROOT || './storage'),
  DB_PATH: path.resolve(process.env.DB_PATH || './data/app.db'),
  MAX_FILE_MB: Number(process.env.MAX_FILE_MB || 200),
  CLIENT_ORIGINS: (process.env.CLIENT_ORIGINS || 'http://localhost:5173')
    .split(',').map(s => s.trim()).filter(Boolean),
};
```

### 6.4 `backend/src/db.js`

```js
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const { DB_PATH, STORAGE_ROOT } = require('./config');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(STORAGE_ROOT, { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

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
  role TEXT NOT NULL DEFAULT 'intern'
    CHECK (role IN ('admin','infra','team_lead','senior','junior','intern')),
  team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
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
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  size INTEGER NOT NULL,
  mime TEXT,
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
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

CREATE TABLE IF NOT EXISTS role_policies (
  role TEXT PRIMARY KEY CHECK (role IN ('senior','junior','intern')),
  max_access TEXT NOT NULL CHECK (max_access IN ('read','read_write'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id);
CREATE INDEX IF NOT EXISTS idx_files_folder ON files(folder_id);
CREATE INDEX IF NOT EXISTS idx_perm_user ON folder_permissions(user_id);

INSERT OR IGNORE INTO role_policies (role, max_access) VALUES
  ('senior','read_write'), ('junior','read'), ('intern','read');
`);

module.exports = db;
```

### 6.5 `backend/src/utils/fsSafe.js`

Prevents path traversal and filename collisions.

```js
const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT } = require('../config');

function safeName(name) {
  const base = path.basename(String(name)).trim();
  const cleaned = base.replace(/[^\w.\- ()]/g, '_').replace(/^\.+/, '_');
  return cleaned.slice(0, 150) || 'unnamed';
}

function slugify(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'team';
}

// Resolve a relative disk_path to an absolute path, guaranteed inside STORAGE_ROOT.
function absPath(relPath) {
  const full = path.resolve(STORAGE_ROOT, relPath);
  if (full !== STORAGE_ROOT && !full.startsWith(STORAGE_ROOT + path.sep)) {
    throw new Error('Invalid path');
  }
  return full;
}

// Return a file name that does not exist yet in dir: report.pdf -> report (1).pdf
function uniqueName(dir, name) {
  const ext = path.extname(name);
  const stem = path.basename(name, ext);
  let candidate = name, i = 1;
  while (fs.existsSync(path.join(dir, candidate))) {
    candidate = `${stem} (${i++})${ext}`;
  }
  return candidate;
}

module.exports = { safeName, slugify, absPath, uniqueName };
```

### 6.6 `backend/src/services/audit.js`

```js
const db = require('../db');

function audit(userId, action, detail = '') {
  db.prepare('INSERT INTO audit_logs (user_id, action, detail) VALUES (?,?,?)')
    .run(userId || null, action, String(detail).slice(0, 500));
}

module.exports = { audit };
```

### 6.7 `backend/src/services/access.js`  (the heart of RBAC)

```js
const db = require('../db');

const RANK = { none: 0, read: 1, read_write: 2 };
const FULL_ACCESS_ROLES = ['admin', 'infra'];
const GRANTABLE_ROLES = ['senior', 'junior', 'intern'];

const getFolder = (id) => db.prepare('SELECT * FROM folders WHERE id = ?').get(id);

function chainToRoot(folder) {
  const chain = [];
  let f = folder;
  while (f) {
    chain.push(f);
    f = f.parent_id ? getFolder(f.parent_id) : null;
  }
  return chain;
}

function roleCap(role) {
  const row = db.prepare('SELECT max_access FROM role_policies WHERE role = ?').get(role);
  return row ? row.max_access : 'read';
}

// Returns 'none' | 'read' | 'read_write'
function getAccess(user, folder) {
  if (!user || !folder || user.status !== 'active') return 'none';
  if (FULL_ACCESS_ROLES.includes(user.role)) return 'read_write';

  if (user.role === 'team_lead') {
    return folder.team_id && folder.team_id === user.team_id ? 'read_write' : 'none';
  }

  // senior / junior / intern: explicit grants on the folder or any ancestor
  const ids = chainToRoot(folder).map((f) => f.id);
  const rows = db
    .prepare(`SELECT access FROM folder_permissions
              WHERE user_id = ? AND folder_id IN (${ids.map(() => '?').join(',')})`)
    .all(user.id, ...ids);

  let best = 'none';
  for (const r of rows) if (RANK[r.access] > RANK[best]) best = r.access;

  const cap = roleCap(user.role);
  return RANK[best] > RANK[cap] ? cap : best;
}

const canRead = (user, folder) => RANK[getAccess(user, folder)] >= RANK.read;
const canWrite = (user, folder) => RANK[getAccess(user, folder)] >= RANK.read_write;

// Who may manage permissions on this folder?
function canManagePermissions(user, folder) {
  if (user.role === 'admin') return true;
  if (user.role === 'team_lead') return !!folder.team_id && folder.team_id === user.team_id;
  return false;
}

// Is `actor` allowed to grant access to `target` user?
function canGrantTo(actor, target, folder) {
  if (actor.role === 'admin') return target.status === 'active';
  if (actor.role === 'team_lead') {
    return (
      target.status === 'active' &&
      GRANTABLE_ROLES.includes(target.role) &&
      target.team_id === actor.team_id &&
      folder.team_id === actor.team_id
    );
  }
  return false;
}

module.exports = {
  RANK, GRANTABLE_ROLES, FULL_ACCESS_ROLES,
  getFolder, getAccess, canRead, canWrite, roleCap,
  canManagePermissions, canGrantTo,
};
```

### 6.8 `backend/src/middleware/auth.js`

```js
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
```

### 6.9 `backend/src/routes/auth.js`

```js
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { JWT_SECRET, JWT_EXPIRES } = require('../config');
const { auth } = require('../middleware/auth');
const { audit } = require('../services/audit');

const router = express.Router();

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
  const { username, password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(username, username);
  if (!user || !bcrypt.compareSync(password || '', user.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  if (user.status === 'pending') return res.status(403).json({ error: 'Your account is awaiting admin approval' });
  if (user.status === 'disabled') return res.status(403).json({ error: 'Your account is disabled' });

  const token = jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: JWT_EXPIRES });
  audit(user.id, 'login');
  res.json({
    token,
    user: { id: user.id, username: user.username, email: user.email, role: user.role, team_id: user.team_id },
  });
});

router.get('/me', auth, (req, res) => res.json(req.user));

module.exports = router;
```

### 6.10 `backend/src/routes/teams.js`

Creating a team also creates its root folder on disk.

```js
const express = require('express');
const fs = require('fs');
const db = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const { slugify, absPath } = require('../utils/fsSafe');
const { audit } = require('../services/audit');

const router = express.Router();
router.use(auth);

router.get('/', (req, res) => {
  res.json(db.prepare('SELECT id, name, slug FROM teams ORDER BY name').all());
});

router.post('/', requireRole('admin'), (req, res) => {
  const name = (req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Team name is required' });

  const slug = slugify(name);
  if (db.prepare('SELECT 1 FROM teams WHERE name = ? OR slug = ?').get(name, slug)) {
    return res.status(409).json({ error: 'Team already exists' });
  }

  const create = db.transaction(() => {
    const t = db.prepare('INSERT INTO teams (name, slug) VALUES (?, ?)').run(name, slug);
    db.prepare(`INSERT INTO folders (name, parent_id, team_id, disk_path, created_by)
                VALUES (?, NULL, ?, ?, ?)`).run(name, t.lastInsertRowid, slug, req.user.id);
    return t.lastInsertRowid;
  });

  const id = create();
  fs.mkdirSync(absPath(slug), { recursive: true });
  audit(req.user.id, 'team.create', name);
  res.status(201).json({ id, name, slug });
});

module.exports = router;
```

### 6.11 `backend/src/routes/users.js`

```js
const express = require('express');
const db = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const { audit } = require('../services/audit');

const router = express.Router();
router.use(auth);

// Admin: list everyone
router.get('/', requireRole('admin'), (req, res) => {
  res.json(db.prepare(`
    SELECT u.id, u.username, u.email, u.role, u.status, u.team_id, t.name AS team_name, u.created_at
    FROM users u LEFT JOIN teams t ON t.id = u.team_id
    ORDER BY u.created_at DESC`).all());
});

// Admin + Team lead: members of a team (used by the "share" dialog)
router.get('/team/:teamId', requireRole('admin', 'team_lead'), (req, res) => {
  const teamId = Number(req.params.teamId);
  if (req.user.role === 'team_lead' && req.user.team_id !== teamId) {
    return res.status(403).json({ error: 'Not your team' });
  }
  res.json(db.prepare(`SELECT id, username, role FROM users
                       WHERE team_id = ? AND status = 'active'
                         AND role IN ('senior','junior','intern')
                       ORDER BY username`).all(teamId));
});

// Admin: approve, change role/team, disable
router.patch('/:id', requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const { role, team_id, status } = req.body || {};
  const roles = ['admin', 'infra', 'team_lead', 'senior', 'junior', 'intern'];
  const statuses = ['pending', 'active', 'disabled'];

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (role && !roles.includes(role)) return res.status(400).json({ error: 'Invalid role' });
  if (status && !statuses.includes(status)) return res.status(400).json({ error: 'Invalid status' });
  if (id === req.user.id && (role !== undefined || status !== undefined)) {
    return res.status(400).json({ error: 'You cannot change your own role or status' });
  }

  db.prepare('UPDATE users SET role = ?, team_id = ?, status = ? WHERE id = ?').run(
    role ?? user.role,
    team_id === undefined ? user.team_id : team_id,
    status ?? user.status,
    id
  );
  audit(req.user.id, 'user.update', `${user.username}: ${JSON.stringify({ role, team_id, status })}`);
  res.json({ ok: true });
});

module.exports = router;
```

### 6.12 `backend/src/routes/policies.js`

```js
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
  if (!['senior', 'junior', 'intern'].includes(role)) return res.status(400).json({ error: 'Invalid role' });
  if (!['read', 'read_write'].includes(max_access)) return res.status(400).json({ error: 'Invalid access level' });

  db.prepare('UPDATE role_policies SET max_access = ? WHERE role = ?').run(max_access, role);
  audit(req.user.id, 'policy.update', `${role} -> ${max_access}`);
  res.json({ ok: true });
});

module.exports = router;
```

### 6.13 `backend/src/routes/folders.js`

```js
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { auth } = require('../middleware/auth');
const A = require('../services/access');
const { safeName, absPath } = require('../utils/fsSafe');
const { audit } = require('../services/audit');

const router = express.Router();
router.use(auth);

// Build breadcrumb trail, only including folders the user can read
function trail(folder, user) {
  const crumbs = [];
  let f = folder;
  while (f) {
    if (A.canRead(user, f)) crumbs.unshift({ id: f.id, name: f.name });
    f = f.parent_id ? A.getFolder(f.parent_id) : null;
  }
  return crumbs;
}

// List folder contents. No ?parent= means the user's entry points.
router.get('/', (req, res) => {
  const user = req.user;
  const parentId = req.query.parent ? Number(req.query.parent) : null;

  if (!parentId) {
    let rows;
    if (['admin', 'infra'].includes(user.role)) {
      rows = db.prepare('SELECT * FROM folders WHERE parent_id IS NULL ORDER BY name').all();
    } else if (user.role === 'team_lead') {
      rows = db.prepare('SELECT * FROM folders WHERE parent_id IS NULL AND team_id = ? ORDER BY name').all(user.team_id);
    } else {
      rows = db.prepare(`SELECT f.* FROM folders f
                         JOIN folder_permissions p ON p.folder_id = f.id
                         WHERE p.user_id = ? ORDER BY f.name`).all(user.id);
    }
    rows = rows.filter((f) => A.canRead(user, f));
    return res.json({
      current: null, breadcrumbs: [], access: 'none',
      folders: rows.map((f) => ({ ...f, access: A.getAccess(user, f) })),
      files: [],
    });
  }

  const current = A.getFolder(parentId);
  if (!current || !A.canRead(user, current)) return res.status(403).json({ error: 'No access to this folder' });

  const folders = db.prepare('SELECT * FROM folders WHERE parent_id = ? ORDER BY name').all(parentId)
    .filter((f) => A.canRead(user, f));
  const files = db.prepare(`SELECT f.id, f.original_name, f.size, f.mime, f.created_at, u.username AS uploaded_by
                            FROM files f LEFT JOIN users u ON u.id = f.uploaded_by
                            WHERE f.folder_id = ? ORDER BY f.original_name`).all(parentId);

  res.json({
    current, breadcrumbs: trail(current, user), access: A.getAccess(user, current),
    canManage: A.canManagePermissions(user, current),
    folders: folders.map((f) => ({ ...f, access: A.getAccess(user, f) })),
    files,
  });
});

// Create sub-folder (needs read & write on the parent)
router.post('/', (req, res) => {
  const name = safeName(req.body?.name || '');
  const parent = A.getFolder(Number(req.body?.parentId));
  if (!parent) return res.status(400).json({ error: 'Parent folder is required' });
  if (!A.canWrite(req.user, parent)) return res.status(403).json({ error: 'Read & write access required' });

  const rel = path.posix.join(parent.disk_path, name);
  if (db.prepare('SELECT 1 FROM folders WHERE disk_path = ?').get(rel)) {
    return res.status(409).json({ error: 'A folder with that name already exists here' });
  }

  fs.mkdirSync(absPath(rel), { recursive: true });
  const info = db.prepare(`INSERT INTO folders (name, parent_id, team_id, disk_path, created_by)
                           VALUES (?,?,?,?,?)`).run(name, parent.id, parent.team_id, rel, req.user.id);
  audit(req.user.id, 'folder.create', rel);
  res.status(201).json({ id: info.lastInsertRowid, name });
});

// Delete folder (read & write required; team root folders can't be deleted)
router.delete('/:id', (req, res) => {
  const folder = A.getFolder(Number(req.params.id));
  if (!folder) return res.status(404).json({ error: 'Not found' });
  if (!folder.parent_id) return res.status(400).json({ error: 'Team root folders cannot be deleted' });
  if (!A.canWrite(req.user, folder)) return res.status(403).json({ error: 'Read & write access required' });

  fs.rmSync(absPath(folder.disk_path), { recursive: true, force: true });
  db.prepare('DELETE FROM folders WHERE id = ?').run(folder.id); // cascades to files + permissions
  audit(req.user.id, 'folder.delete', folder.disk_path);
  res.json({ ok: true });
});

// ----- Permissions -----
router.get('/:id/permissions', (req, res) => {
  const folder = A.getFolder(Number(req.params.id));
  if (!folder || !A.canManagePermissions(req.user, folder)) return res.status(403).json({ error: 'Not allowed' });
  res.json(db.prepare(`SELECT p.id, p.user_id, u.username, u.role, p.access
                       FROM folder_permissions p JOIN users u ON u.id = p.user_id
                       WHERE p.folder_id = ? ORDER BY u.username`).all(folder.id));
});

router.post('/:id/permissions', (req, res) => {
  const folder = A.getFolder(Number(req.params.id));
  const { userId, access } = req.body || {};
  if (!folder || !A.canManagePermissions(req.user, folder)) return res.status(403).json({ error: 'Not allowed' });
  if (!['read', 'read_write'].includes(access)) return res.status(400).json({ error: 'Invalid access level' });

  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(userId));
  if (!target || !A.canGrantTo(req.user, target, folder)) {
    return res.status(403).json({ error: 'You cannot grant access to this user' });
  }
  if (A.RANK[access] > A.RANK[A.roleCap(target.role)]) {
    return res.status(403).json({ error: `Admin policy limits ${target.role} to ${A.roleCap(target.role)}` });
  }

  db.prepare(`INSERT INTO folder_permissions (folder_id, user_id, access, granted_by) VALUES (?,?,?,?)
              ON CONFLICT(folder_id, user_id) DO UPDATE SET access = excluded.access, granted_by = excluded.granted_by`)
    .run(folder.id, target.id, access, req.user.id);
  audit(req.user.id, 'permission.grant', `${target.username} ${access} on ${folder.disk_path}`);
  res.json({ ok: true });
});

router.delete('/:id/permissions/:userId', (req, res) => {
  const folder = A.getFolder(Number(req.params.id));
  if (!folder || !A.canManagePermissions(req.user, folder)) return res.status(403).json({ error: 'Not allowed' });
  db.prepare('DELETE FROM folder_permissions WHERE folder_id = ? AND user_id = ?')
    .run(folder.id, Number(req.params.userId));
  audit(req.user.id, 'permission.revoke', `user ${req.params.userId} on ${folder.disk_path}`);
  res.json({ ok: true });
});

module.exports = router;
```

### 6.14 `backend/src/routes/files.js`

```js
const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const db = require('../db');
const { auth } = require('../middleware/auth');
const A = require('../services/access');
const { absPath, safeName, uniqueName } = require('../utils/fsSafe');
const { MAX_FILE_MB } = require('../config');
const { audit } = require('../services/audit');

const router = express.Router();
router.use(auth);

// Check write access BEFORE multer touches the disk
function prepareUpload(req, res, next) {
  const folder = A.getFolder(Number(req.query.folderId));
  if (!folder) return res.status(400).json({ error: 'folderId is required' });
  if (!A.canWrite(req.user, folder)) return res.status(403).json({ error: 'Read & write access required' });
  req.targetFolder = folder;
  req.targetDir = absPath(folder.disk_path);
  fs.mkdirSync(req.targetDir, { recursive: true });
  next();
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, req.targetDir),
    filename: (req, file, cb) => cb(null, uniqueName(req.targetDir, safeName(file.originalname))),
  }),
  limits: { fileSize: MAX_FILE_MB * 1024 * 1024 },
});

router.post('/upload', prepareUpload, upload.array('files', 20), (req, res) => {
  const insert = db.prepare(`INSERT INTO files (folder_id, original_name, stored_name, size, mime, uploaded_by)
                             VALUES (?,?,?,?,?,?)`);
  const saved = req.files.map((f) => {
    insert.run(req.targetFolder.id, f.filename, f.filename, f.size, f.mimetype, req.user.id);
    audit(req.user.id, 'file.upload', path.posix.join(req.targetFolder.disk_path, f.filename));
    return f.filename;
  });
  res.status(201).json({ uploaded: saved });
});

router.get('/:id/download', (req, res) => {
  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(Number(req.params.id));
  if (!file) return res.status(404).json({ error: 'File not found' });
  const folder = A.getFolder(file.folder_id);
  if (!A.canRead(req.user, folder)) return res.status(403).json({ error: 'No access' });

  const full = absPath(path.posix.join(folder.disk_path, file.stored_name));
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'File missing on disk' });
  audit(req.user.id, 'file.download', file.original_name);
  res.download(full, file.original_name);
});

router.delete('/:id', (req, res) => {
  const file = db.prepare('SELECT * FROM files WHERE id = ?').get(Number(req.params.id));
  if (!file) return res.status(404).json({ error: 'File not found' });
  const folder = A.getFolder(file.folder_id);
  if (!A.canWrite(req.user, folder)) return res.status(403).json({ error: 'Read & write access required' });

  fs.rmSync(absPath(path.posix.join(folder.disk_path, file.stored_name)), { force: true });
  db.prepare('DELETE FROM files WHERE id = ?').run(file.id);
  audit(req.user.id, 'file.delete', file.original_name);
  res.json({ ok: true });
});

module.exports = router;
```

### 6.15 `backend/src/server.js`

```js
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const { PORT, CLIENT_ORIGINS } = require('./config');
require('./db');

const app = express();
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || CLIENT_ORIGINS.includes(origin)) return callback(null, true);
    if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)(:\d+)?$/.test(origin)) {
      return callback(null, true);
    }
    return callback(new Error(`Origin ${origin} is not allowed by CORS`));
  },
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));

app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, max: 100 }), require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/teams', require('./routes/teams'));
app.use('/api/folders', require('./routes/folders'));
app.use('/api/files', require('./routes/files'));
app.use('/api/policies', require('./routes/policies'));

app.get('/api/health', (req, res) => res.json({ ok: true }));

// Production: serve the built React app from the same server
const dist = path.resolve(__dirname, '../../frontend/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, req, res, next) => {
  console.error(err);
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File too large' });
  res.status(500).json({ error: 'Something went wrong' });
});

app.listen(PORT, '0.0.0.0', () => console.log(`File share backend on http://0.0.0.0:${PORT}`));
```

### 6.16 `backend/src/seed.js`

Creates the first admin, plus optional starter teams.

```js
require('dotenv').config();
const fs = require('fs');
const bcrypt = require('bcryptjs');
const db = require('./db');
const { absPath, slugify } = require('./utils/fsSafe');

const { ADMIN_USERNAME = 'admin', ADMIN_EMAIL = 'admin@company.local', ADMIN_PASSWORD } = process.env;
if (!ADMIN_PASSWORD) throw new Error('Set ADMIN_PASSWORD in .env first');

if (!db.prepare('SELECT 1 FROM users WHERE username = ?').get(ADMIN_USERNAME)) {
  db.prepare(`INSERT INTO users (username, email, password_hash, role, status) VALUES (?,?,?,?, 'active')`)
    .run(ADMIN_USERNAME, ADMIN_EMAIL, bcrypt.hashSync(ADMIN_PASSWORD, 12), 'admin');
  console.log(`Admin created: ${ADMIN_USERNAME}`);
} else {
  console.log('Admin already exists');
}

// Starter teams (edit freely, or create them later from the Admin page)
for (const name of ['Engineering', 'Infra', 'Design']) {
  const slug = slugify(name);
  if (db.prepare('SELECT 1 FROM teams WHERE slug = ?').get(slug)) continue;
  const t = db.prepare('INSERT INTO teams (name, slug) VALUES (?, ?)').run(name, slug);
  db.prepare('INSERT INTO folders (name, parent_id, team_id, disk_path) VALUES (?, NULL, ?, ?)')
    .run(name, t.lastInsertRowid, slug);
  fs.mkdirSync(absPath(slug), { recursive: true });
  console.log(`Team created: ${name}`);
}
```

### 6.17 Run the backend

```bash
npm run seed     # first time only
npm run dev      # http://localhost:4000/api/health
```

---

## 7. Frontend Setup

```bash
cd ../frontend
npm install
npm install axios react-router-dom
```

### 7.1 `frontend/vite.config.js`

```js
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,            // reachable from other machines on the LAN
    port: 5173,
    proxy: { '/api': 'http://localhost:4000' },
  },
});
```

### 7.2 `frontend/src/api.js`

```js
import axios from 'axios';

const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || '/api' });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (r) => r,
  (e) => {
    if (e.response?.status === 401 && location.pathname !== '/login') {
      localStorage.removeItem('token');
      location.href = '/login';
    }
    return Promise.reject(e);
  }
);

export const errMsg = (e) => e.response?.data?.error || 'Something went wrong';
export default api;
```

### 7.3 `frontend/src/AuthContext.jsx`

```jsx
import { createContext, useContext, useEffect, useState } from 'react';
import api from './api';

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!localStorage.getItem('token')) return setLoading(false);
    api.get('/auth/me').then((r) => setUser(r.data)).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const login = async (username, password) => {
    const { data } = await api.post('/auth/login', { username, password });
    localStorage.setItem('token', data.token);
    setUser(data.user);
  };

  const logout = () => {
    localStorage.removeItem('token');
    setUser(null);
  };

  return <AuthCtx.Provider value={{ user, loading, login, logout }}>{children}</AuthCtx.Provider>;
}
```

### 7.4 `frontend/src/main.jsx`

```jsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './AuthContext';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
```

### 7.5 `frontend/src/App.jsx`

```jsx
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './AuthContext';
import Login from './pages/Login';
import Signup from './pages/Signup';
import Browser from './pages/Browser';
import Admin from './pages/Admin';

function Protected({ children, roles }) {
  const { user, loading } = useAuth();
  if (loading) return <p className="center">Loading…</p>;
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return children;
}

function Layout({ children }) {
  const { user, logout } = useAuth();
  return (
    <>
      <header className="nav">
        <strong>📁 Internal File Share</strong>
        <nav>
          <Link to="/">Files</Link>
          {user.role === 'admin' && <Link to="/admin">Admin</Link>}
        </nav>
        <span>
          {user.username} <em>({user.role.replace('_', ' ')})</em>{' '}
          <button onClick={logout}>Logout</button>
        </span>
      </header>
      <main className="container">{children}</main>
    </>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<Signup />} />
      <Route path="/" element={<Protected><Layout><Browser /></Layout></Protected>} />
      <Route path="/admin" element={<Protected roles={['admin']}><Layout><Admin /></Layout></Protected>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
```

### 7.6 `frontend/src/pages/Login.jsx`

```jsx
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { errMsg } from '../api';

export default function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({ username: '', password: '' });
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    try {
      await login(form.username, form.password);
      nav('/');
    } catch (err) {
      setError(errMsg(err));
    }
  };

  return (
    <form className="card auth" onSubmit={submit}>
      <h2>Sign in</h2>
      {error && <p className="error">{error}</p>}
      <input placeholder="Username or email" value={form.username}
        onChange={(e) => setForm({ ...form, username: e.target.value })} required />
      <input type="password" placeholder="Password" value={form.password}
        onChange={(e) => setForm({ ...form, password: e.target.value })} required />
      <button type="submit">Login</button>
      <p>No account? <Link to="/signup">Sign up</Link></p>
    </form>
  );
}
```

### 7.7 `frontend/src/pages/Signup.jsx`

```jsx
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { errMsg } from '../api';

export default function Signup() {
  const [teams, setTeams] = useState([]);
  const [form, setForm] = useState({ username: '', email: '', password: '', teamId: '' });
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => { api.get('/auth/teams').then((r) => setTeams(r.data)); }, []);

  const submit = async (e) => {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      const { data } = await api.post('/auth/signup', { ...form, teamId: form.teamId || null });
      setMsg(data.message);
    } catch (err) {
      setError(errMsg(err));
    }
  };

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <form className="card auth" onSubmit={submit}>
      <h2>Create account</h2>
      {error && <p className="error">{error}</p>}
      {msg && <p className="success">{msg}</p>}
      <input placeholder="Username" value={form.username} onChange={set('username')} required />
      <input type="email" placeholder="Email" value={form.email} onChange={set('email')} required />
      <input type="password" placeholder="Password (min 8 chars)" value={form.password} onChange={set('password')} required />
      <select value={form.teamId} onChange={set('teamId')}>
        <option value="">Select your team</option>
        {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <button type="submit">Sign up</button>
      <p>Already registered? <Link to="/login">Sign in</Link></p>
    </form>
  );
}
```

### 7.8 `frontend/src/pages/Browser.jsx`

File browser: navigate, create folder, upload, download, delete, and manage permissions.

```jsx
import { useCallback, useEffect, useRef, useState } from 'react';
import api, { errMsg } from '../api';
import { useAuth } from '../AuthContext';

const fmtSize = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const label = { read: 'Read only', read_write: 'Read & write', none: 'No access' };

function PermissionsDialog({ folder, onClose }) {
  const { user } = useAuth();
  const [perms, setPerms] = useState([]);
  const [members, setMembers] = useState([]);
  const [userId, setUserId] = useState('');
  const [access, setAccess] = useState('read');
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.get(`/folders/${folder.id}/permissions`).then((r) => setPerms(r.data));
    if (folder.team_id) api.get(`/users/team/${folder.team_id}`).then((r) => setMembers(r.data));
  }, [folder]);
  useEffect(load, [load]);

  const grant = async () => {
    setError('');
    try { await api.post(`/folders/${folder.id}/permissions`, { userId, access }); load(); }
    catch (e) { setError(errMsg(e)); }
  };
  const revoke = async (uid) => { await api.delete(`/folders/${folder.id}/permissions/${uid}`); load(); };

  return (
    <div className="modal"><div className="card">
      <h3>Share “{folder.name}”</h3>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <select value={userId} onChange={(e) => setUserId(e.target.value)}>
          <option value="">Select member</option>
          {members.map((m) => <option key={m.id} value={m.id}>{m.username} ({m.role})</option>)}
        </select>
        <select value={access} onChange={(e) => setAccess(e.target.value)}>
          <option value="read">Read only</option>
          <option value="read_write">Read & write</option>
        </select>
        <button onClick={grant} disabled={!userId}>Grant</button>
      </div>
      <table>
        <thead><tr><th>User</th><th>Role</th><th>Access</th><th /></tr></thead>
        <tbody>
          {perms.map((p) => (
            <tr key={p.id}><td>{p.username}</td><td>{p.role}</td><td>{label[p.access]}</td>
              <td><button onClick={() => revoke(p.user_id)}>Revoke</button></td></tr>
          ))}
        </tbody>
      </table>
      <button onClick={onClose}>Close</button>
    </div></div>
  );
}

export default function Browser() {
  const { user } = useAuth();
  const [parent, setParent] = useState(null);
  const [data, setData] = useState({ folders: [], files: [], breadcrumbs: [] });
  const [error, setError] = useState('');
  const [sharing, setSharing] = useState(false);
  const fileInput = useRef();

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/folders', { params: parent ? { parent } : {} });
      setData(data); setError('');
    } catch (e) { setError(errMsg(e)); }
  }, [parent]);
  useEffect(() => { load(); }, [load]);

  const canWrite = data.access === 'read_write';

  const newFolder = async () => {
    const name = prompt('Folder name');
    if (!name) return;
    try { await api.post('/folders', { name, parentId: parent }); load(); } catch (e) { setError(errMsg(e)); }
  };

  const upload = async (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f));
    try { await api.post('/files/upload', fd, { params: { folderId: parent } }); load(); }
    catch (err) { setError(errMsg(err)); }
    e.target.value = '';
  };

  const download = async (file) => {
    const res = await api.get(`/files/${file.id}/download`, { responseType: 'blob' });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url; a.download = file.original_name; a.click();
    URL.revokeObjectURL(url);
  };

  const delFile = async (f) => { if (confirm(`Delete ${f.original_name}?`)) { await api.delete(`/files/${f.id}`).catch((e) => setError(errMsg(e))); load(); } };
  const delFolder = async (f) => { if (confirm(`Delete folder ${f.name} and everything inside?`)) { await api.delete(`/folders/${f.id}`).catch((e) => setError(errMsg(e))); load(); } };

  return (
    <div className="card">
      <div className="crumbs">
        <a onClick={() => setParent(null)}>Home</a>
        {data.breadcrumbs.map((b) => (<span key={b.id}> / <a onClick={() => setParent(b.id)}>{b.name}</a></span>))}
        {parent && <em> — {label[data.access]}</em>}
      </div>

      {error && <p className="error">{error}</p>}

      {parent && (
        <div className="row">
          {canWrite && <button onClick={newFolder}>+ New folder</button>}
          {canWrite && <button onClick={() => fileInput.current.click()}>⬆ Upload</button>}
          {data.canManage && <button onClick={() => setSharing(true)}>👥 Share</button>}
          <input ref={fileInput} type="file" multiple hidden onChange={upload} />
        </div>
      )}

      <table>
        <thead><tr><th>Name</th><th>Size</th><th>Uploaded by</th><th>Access</th><th /></tr></thead>
        <tbody>
          {data.folders.map((f) => (
            <tr key={`d${f.id}`}>
              <td><a onClick={() => setParent(f.id)}>📁 {f.name}</a></td><td>—</td><td>—</td><td>{label[f.access]}</td>
              <td>{f.access === 'read_write' && f.parent_id && <button onClick={() => delFolder(f)}>Delete</button>}</td>
            </tr>
          ))}
          {data.files.map((f) => (
            <tr key={`f${f.id}`}>
              <td>📄 {f.original_name}</td><td>{fmtSize(f.size)}</td><td>{f.uploaded_by || '—'}</td><td />
              <td>
                <button onClick={() => download(f)}>Download</button>
                {canWrite && <button onClick={() => delFile(f)}>Delete</button>}
              </td>
            </tr>
          ))}
          {!data.folders.length && !data.files.length && (
            <tr><td colSpan="5">{parent ? 'This folder is empty.' : 'No folders have been shared with you yet.'}</td></tr>
          )}
        </tbody>
      </table>

      {sharing && data.current && <PermissionsDialog folder={data.current} onClose={() => setSharing(false)} />}
    </div>
  );
}
```

### 7.9 `frontend/src/pages/Admin.jsx`

Approve users, change roles/teams, set role policies, create teams.

```jsx
import { useEffect, useState } from 'react';
import api, { errMsg } from '../api';

const ROLES = ['admin', 'infra', 'team_lead', 'senior', 'junior', 'intern'];

export default function Admin() {
  const [users, setUsers] = useState([]);
  const [teams, setTeams] = useState([]);
  const [policies, setPolicies] = useState([]);
  const [teamName, setTeamName] = useState('');
  const [error, setError] = useState('');

  const load = () => {
    api.get('/users').then((r) => setUsers(r.data));
    api.get('/teams').then((r) => setTeams(r.data));
    api.get('/policies').then((r) => setPolicies(r.data));
  };
  useEffect(load, []);

  const update = async (id, patch) => {
    try { await api.patch(`/users/${id}`, patch); load(); } catch (e) { setError(errMsg(e)); }
  };
  const setPolicy = async (role, max_access) => { await api.put(`/policies/${role}`, { max_access }); load(); };
  const addTeam = async () => {
    try { await api.post('/teams', { name: teamName }); setTeamName(''); load(); } catch (e) { setError(errMsg(e)); }
  };

  return (
    <>
      {error && <p className="error">{error}</p>}

      <div className="card">
        <h3>Access policy per role</h3>
        <p>Maximum access a team lead (or admin) can give to each role.</p>
        {policies.map((p) => (
          <div className="row" key={p.role}>
            <strong style={{ width: 80 }}>{p.role}</strong>
            <select value={p.max_access} onChange={(e) => setPolicy(p.role, e.target.value)}>
              <option value="read">Read only</option>
              <option value="read_write">Read & write</option>
            </select>
          </div>
        ))}
      </div>

      <div className="card">
        <h3>Teams</h3>
        <div className="row">
          <input placeholder="New team name" value={teamName} onChange={(e) => setTeamName(e.target.value)} />
          <button onClick={addTeam} disabled={!teamName.trim()}>Create team</button>
        </div>
        <p>{teams.map((t) => t.name).join(', ')}</p>
      </div>

      <div className="card">
        <h3>Users</h3>
        <table>
          <thead><tr><th>User</th><th>Email</th><th>Team</th><th>Role</th><th>Status</th></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.username}</td><td>{u.email}</td>
                <td>
                  <select value={u.team_id || ''} onChange={(e) => update(u.id, { team_id: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">—</option>
                    {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </td>
                <td>
                  <select value={u.role} onChange={(e) => update(u.id, { role: e.target.value })}>
                    {ROLES.map((r) => <option key={r}>{r}</option>)}
                  </select>
                </td>
                <td>
                  <select value={u.status} onChange={(e) => update(u.id, { status: e.target.value })}>
                    <option>pending</option><option>active</option><option>disabled</option>
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
```

### 7.10 `frontend/src/styles.css`

```css
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; background: #f4f6f8; color: #1b2430; }
.nav { display: flex; justify-content: space-between; align-items: center; gap: 16px;
       padding: 12px 24px; background: #1b2430; color: #fff; }
.nav nav a { color: #9ecbff; margin-right: 16px; text-decoration: none; }
.container { max-width: 1000px; margin: 24px auto; padding: 0 16px; }
.card { background: #fff; border-radius: 10px; padding: 20px; margin-bottom: 16px;
        box-shadow: 0 1px 3px rgba(0,0,0,.1); }
.auth { max-width: 380px; margin: 80px auto; display: flex; flex-direction: column; gap: 12px; }
input, select, button { padding: 8px 12px; border: 1px solid #c8d0d9; border-radius: 6px; font-size: 14px; }
button { background: #2563eb; color: #fff; border: 0; cursor: pointer; margin-right: 6px; }
button:disabled { opacity: .5; cursor: not-allowed; }
table { width: 100%; border-collapse: collapse; margin: 12px 0; }
th, td { text-align: left; padding: 8px; border-bottom: 1px solid #e5e9ee; }
a { color: #2563eb; cursor: pointer; }
.row { display: flex; gap: 8px; align-items: center; margin: 8px 0; flex-wrap: wrap; }
.error { color: #b91c1c; } .success { color: #15803d; }
.modal { position: fixed; inset: 0; background: rgba(0,0,0,.4); display: grid; place-items: center; }
.modal .card { width: min(600px, 92vw); }
.center { text-align: center; margin-top: 80px; }
```

### 7.11 Run the frontend

```bash
npm run dev      # http://localhost:5173
```

---

## 8. First Run Checklist

1. Start backend: `cd backend && npm run seed && npm run dev`
2. Start frontend: `cd frontend && npm run dev`
3. Log in as the admin from `.env` at `http://localhost:5173`
4. Go to **Admin**, review the default role policies, and create any additional teams
5. Ask people to sign up; in **Admin → Users** set each person's **team**, **role** and change status to **active**
6. Team leads log in, open their team folder, create sub-folders, and use **Share** to grant seniors, juniors and interns access
7. Check on disk: `backend/storage/<team-slug>/...` contains the real folders and uploaded files

---

## 9. API Reference

| Method | Endpoint                                  | Who                         | Purpose                                  |
|--------|-------------------------------------------|-----------------------------|------------------------------------------|
| POST   | `/api/auth/signup`                        | Public                      | Register (starts as pending)             |
| POST   | `/api/auth/login`                         | Public                      | Get JWT                                  |
| GET    | `/api/auth/me`                            | Logged in                   | Current user                             |
| GET    | `/api/auth/teams`                         | Public                      | Teams for signup dropdown                |
| GET    | `/api/users`                              | Admin                       | List all users                           |
| PATCH  | `/api/users/:id`                          | Admin                       | Approve, change role/team/status         |
| GET    | `/api/users/team/:teamId`                 | Admin, Team lead            | Shareable members of a team              |
| GET/POST | `/api/teams`                            | Logged in / Admin           | List / create teams                      |
| GET/PUT | `/api/policies`, `/api/policies/:role`   | Logged in / Admin           | View / set max access per role           |
| GET    | `/api/folders?parent=`                    | By access                   | List folder contents                     |
| POST   | `/api/folders`                            | Read & write                | Create folder                            |
| DELETE | `/api/folders/:id`                        | Read & write                | Delete folder                            |
| GET/POST/DELETE | `/api/folders/:id/permissions`   | Admin, Team lead (own team) | Manage who can access a folder           |
| POST   | `/api/files/upload?folderId=`             | Read & write                | Upload files                             |
| GET    | `/api/files/:id/download`                 | Read                        | Download file                            |
| DELETE | `/api/files/:id`                          | Read & write                | Delete file                              |

---

## 10. Deploying on the Internal Network

### Option A: Single server (recommended)

```bash
cd frontend && npm run build          # creates frontend/dist
cd ../backend && npm start            # serves API + built UI on port 4000
```

Open `http://<server-ip>:4000` from any machine on the LAN. Set `CLIENT_ORIGINS` accordingly if you use a separate frontend host.
This direct Node setup is HTTP-only; for browser secure-context features, use
the Docker HTTPS setup above or place a TLS-terminating reverse proxy in front
of Node and give clients a certificate they trust.

### Keep it running

```bash
npm install -g pm2
pm2 start src/server.js --name file-share
pm2 save && pm2 startup
```

### Open the firewall port

- Linux (ufw): `sudo ufw allow 4000/tcp`
- Windows: allow inbound TCP 4000 in Windows Defender Firewall

### HTTPS (recommended)

Put Nginx or Caddy in front with an internal certificate, since passwords and files travel over the network.

---

## 11. Security Notes

- Change `JWT_SECRET` and the seeded admin password before real use
- Every request re-reads the user from the DB, so disabling or demoting a user takes effect immediately
- Access is enforced on the server for every API call; the React UI only hides buttons
- File names are sanitised and every disk path is checked to stay inside `STORAGE_ROOT` (no path traversal)
- Passwords are hashed with bcrypt (cost 12); auth routes are rate limited
- Back up both `backend/data/app.db` and `backend/storage/` together
- Optional hardening: virus scanning on upload, allowed file-type list, per-user storage quotas, password reset flow, HTTPS-only cookies instead of `localStorage` tokens

## 12. Troubleshooting

| Problem                                  | Fix                                                                                   |
|------------------------------------------|---------------------------------------------------------------------------------------|
| `better-sqlite3` reports a missing bindings file | From the project root, run `npm install-scripts approve better-sqlite3 esbuild`, then `npm --workspace backend rebuild better-sqlite3`. Restart the backend after the rebuild. On Ubuntu, if compilation fails, install build tools with `sudo apt install build-essential python3 make g++`, then repeat the rebuild. Use a supported Node.js version. |
| CORS error from another PC               | Add the frontend's exact origin (scheme, host and port, without a path) to `CLIENT_ORIGINS` in `backend/.env`, then restart the backend |
| Can't log in after signup                | Admin must set status to **active** in Admin → Users                                  |
| Team lead sees no folders                | Admin must assign the user a **team** and the `team_lead` role                        |
| Intern can't be given write access       | Admin policy for `intern` is `read`; change it in Admin → Access policy               |
| 413 on upload                            | Check `MAX_FILE_MB`, your reverse proxy's request-body limit, and the user's storage quota |

## 13. Possible Next Steps

- Move/rename files and folders, folder zip download
- Share links with expiry
- Storage quotas per team
- Audit log viewer page for admin and infra
- LDAP / SSO login


checking git pull