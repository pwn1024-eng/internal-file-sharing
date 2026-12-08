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
function uniqueName(dir, name, reserved = new Set()) {
  const ext = path.extname(name);
  const stem = path.basename(name, ext);
  let candidate = name, i = 1;
  while (fs.existsSync(path.join(dir, candidate)) || reserved.has(candidate)) {
    candidate = `${stem} (${i++})${ext}`;
  }
  reserved.add(candidate);
  return candidate;
}

module.exports = { safeName, slugify, absPath, uniqueName };

