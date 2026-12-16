const express = require('express');
const fs = require('fs');
const db = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const { slugify, absPath } = require('../utils/fsSafe');
const { audit } = require('../services/audit');

const router = express.Router();
router.use(auth);

router.get('/', (req, res) => {
  if (['admin', 'super_admin', 'infra'].includes(req.user.role)) {
    res.json(db.prepare(`SELECT t.id, t.name, t.slug,
                                COALESCE((SELECT SUM(f.size) FROM files f
                                          JOIN folders folder ON folder.id = f.folder_id
                                          WHERE folder.team_id = t.id), 0) AS storage_used_bytes
                         FROM teams t ORDER BY t.name`).all());
  } else if (req.user.team_id) {
    res.json(db.prepare(`SELECT t.id, t.name, t.slug,
                                COALESCE((SELECT SUM(f.size) FROM files f
                                          JOIN folders folder ON folder.id = f.folder_id
                                          WHERE folder.team_id = t.id), 0) AS storage_used_bytes
                         FROM teams t WHERE t.id = ?`).all(req.user.team_id));
  } else {
    res.json([]);
  }
});

router.post('/', requireRole('admin', 'super_admin'), (req, res) => {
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

router.patch('/:id', requireRole('admin', 'super_admin'), (req, res) => {
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(Number(req.params.id));
  if (!team) return res.status(404).json({ error: 'Team not found' });

  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!name || name.length > 100) {
    return res.status(400).json({ error: 'Team name must be between 1 and 100 characters' });
  }
  if (name === team.name) return res.status(400).json({ error: 'Team already has that name' });
  if (db.prepare('SELECT 1 FROM teams WHERE name = ? AND id != ?').get(name, team.id)) {
    return res.status(409).json({ error: 'A team with that name already exists' });
  }

  const rootFolder = db.prepare('SELECT id FROM folders WHERE team_id = ? AND parent_id IS NULL').get(team.id);
  if (!rootFolder) return res.status(500).json({ error: 'Team root folder not found' });

  const rename = db.transaction(() => {
    db.prepare('UPDATE teams SET name = ? WHERE id = ?').run(name, team.id);
    db.prepare('UPDATE folders SET name = ? WHERE id = ?').run(name, rootFolder.id);
  });
  rename();

  audit(req.user.id, 'team.rename', `${team.name} -> ${name}`);
  res.json({ ok: true, id: team.id, name, slug: team.slug });
});

router.delete('/:id', requireRole('admin', 'super_admin'), (req, res) => {
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(Number(req.params.id));
  if (!team) return res.status(404).json({ error: 'Team not found' });

  const memberCount = db.prepare('SELECT COUNT(*) AS count FROM users WHERE team_id = ?').get(team.id).count;
  const subfolderCount = db.prepare('SELECT COUNT(*) AS count FROM folders WHERE team_id = ? AND parent_id IS NOT NULL')
    .get(team.id).count;
  const fileCount = db.prepare(`SELECT COUNT(*) AS count FROM files f
                                JOIN folders folder ON folder.id = f.folder_id
                                WHERE folder.team_id = ?`).get(team.id).count;
  if (memberCount || subfolderCount || fileCount) {
    return res.status(409).json({
      error: 'Only empty teams with no members, files, or subfolders can be deleted. Move or remove their contents first.',
    });
  }

  const rootFolder = db.prepare('SELECT disk_path FROM folders WHERE team_id = ? AND parent_id IS NULL').get(team.id);
  const rootPath = absPath(rootFolder ? rootFolder.disk_path : team.slug);
  let removedDirectory = false;
  if (fs.existsSync(rootPath)) {
    if (!fs.statSync(rootPath).isDirectory()) {
      return res.status(409).json({ error: 'Team storage path is not a directory' });
    }
    if (fs.readdirSync(rootPath).length) {
      return res.status(409).json({ error: 'Team storage directory is not empty' });
    }
    fs.rmdirSync(rootPath);
    removedDirectory = true;
  }

  try {
    db.prepare('DELETE FROM teams WHERE id = ?').run(team.id);
  } catch (error) {
    if (removedDirectory) fs.mkdirSync(rootPath, { recursive: true });
    throw error;
  }

  audit(req.user.id, 'team.delete', team.name);
  res.json({ ok: true });
});

module.exports = router;
