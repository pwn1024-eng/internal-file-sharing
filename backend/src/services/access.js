const db = require('../db');
const { isCrossTeamSharingEnabled, isGroupWideAccessEnabled } = require('./settings');

const RANK = { none: 0, read: 1, read_write: 2 };
// Administrators can browse and manage files across all teams. Keep this
// centralized so folder and file checks apply the same access rule.
const FULL_ACCESS_ROLES = ['admin', 'super_admin', 'infra'];
const MANAGER_ROLES = ['reporting_manager', 'team_lead'];
const GRANTABLE_ROLES = ['team_lead', 'senior', 'junior', 'intern'];

const getFolder = (id) => db.prepare('SELECT * FROM folders WHERE id = ?').get(id);
const getFile = (id) => db.prepare('SELECT * FROM files WHERE id = ?').get(id);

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

// Returns 'none' | 'read' | 'read_write' for a folder
function getAccess(user, folder) {
  if (!user || !folder || user.status !== 'active') return 'none';
  if (FULL_ACCESS_ROLES.includes(user.role)) return 'read_write';
  if (folder.team_id !== user.team_id && !isCrossTeamSharingEnabled()) return 'none';

  // Reporting managers and team leads have full access within their group/team
  if (MANAGER_ROLES.includes(user.role) && folder.team_id && folder.team_id === user.team_id) {
    return 'read_write';
  }

  // Explicit grants on the folder or any ancestor
  const ids = chainToRoot(folder).map((f) => f.id);
  if (!ids.length) return 'none';

  const rows = db
    .prepare(`SELECT access FROM folder_permissions
              WHERE user_id = ? AND folder_id IN (${ids.map(() => '?').join(',')})`)
    .all(user.id, ...ids);

  let best = 'none';
  for (const r of rows) {
    if (RANK[r.access] > RANK[best]) best = r.access;
  }

  if (best === 'none' && isGroupWideAccessEnabled() && user.team_id && folder.team_id === user.team_id) {
    best = 'read';
  }

  const cap = roleCap(user.role);
  return RANK[best] > RANK[cap] ? cap : best;
}

// Returns 'none' | 'read' | 'read_write' for an individual file
function getFileAccess(user, file) {
  if (!user || !file || user.status !== 'active') return 'none';
  if (FULL_ACCESS_ROLES.includes(user.role)) return 'read_write';

  const folder = typeof file.folder_id === 'number' ? getFolder(file.folder_id) : null;
  if (!folder) return 'none';
  if (folder.team_id !== user.team_id && !isCrossTeamSharingEnabled()) return 'none';

  // Reporting managers and team leads have full access to files within their group/team
  if (MANAGER_ROLES.includes(user.role) && folder.team_id && folder.team_id === user.team_id) {
    return 'read_write';
  }

  // Check explicit file-level permissions first
  const filePerm = db
    .prepare('SELECT access FROM file_permissions WHERE file_id = ? AND user_id = ?')
    .get(file.id, user.id);

  if (filePerm) {
    if (filePerm.access === 'none') {
      // Explicitly restricted file in this folder
      return 'none';
    }
    const cap = roleCap(user.role);
    return RANK[filePerm.access] > RANK[cap] ? cap : filePerm.access;
  }

  // If no explicit file permission, inherit folder permission
  return getAccess(user, folder);
}

const canRead = (user, folder) => RANK[getAccess(user, folder)] >= RANK.read;
const canWrite = (user, folder) => RANK[getAccess(user, folder)] >= RANK.read_write;

const canReadFile = (user, file) => RANK[getFileAccess(user, file)] >= RANK.read;
const canWriteFile = (user, file) => RANK[getFileAccess(user, file)] >= RANK.read_write;

function canReadFolderEntry(user, folder) {
  if (canRead(user, folder)) return true;

  const explicitlySharedFiles = db
    .prepare(`SELECT f.id, f.folder_id FROM files f
              JOIN file_permissions p ON p.file_id = f.id
              WHERE f.folder_id = ? AND p.user_id = ? AND p.access IN ('read', 'read_write')`)
    .all(folder.id, user.id);
  return explicitlySharedFiles.some((file) => canReadFile(user, file));
}

// Who may manage permissions on this folder?
function canManagePermissions(user, folder) {
  if (['admin', 'super_admin'].includes(user.role)) return true;
  if (user.role === 'reporting_manager' || user.role === 'team_lead') {
    return !!folder.team_id && folder.team_id === user.team_id;
  }
  return false;
}

// Is `actor` allowed to grant/restrict access to `target` user?
function canGrantTo(actor, target, folder) {
  if (['admin', 'super_admin'].includes(actor.role)) {
    return target.status === 'active' &&
      (target.team_id === folder.team_id || isCrossTeamSharingEnabled());
  }
  const sameTeam = target.team_id === actor.team_id;
  const mayShareAcrossTeams = sameTeam || isCrossTeamSharingEnabled();
  if (actor.role === 'reporting_manager') {
    return (
      target.status === 'active' &&
      ['team_lead', 'senior', 'junior', 'intern'].includes(target.role) &&
      mayShareAcrossTeams &&
      folder.team_id === actor.team_id
    );
  }
  if (actor.role === 'team_lead') {
    return (
      target.status === 'active' &&
      ['senior', 'junior', 'intern'].includes(target.role) &&
      mayShareAcrossTeams &&
      folder.team_id === actor.team_id
    );
  }
  return false;
}

module.exports = {
  RANK,
  GRANTABLE_ROLES,
  FULL_ACCESS_ROLES,
  MANAGER_ROLES,
  getFolder,
  getFile,
  chainToRoot,
  roleCap,
  getAccess,
  getFileAccess,
  canRead,
  canReadFolderEntry,
  canWrite,
  canReadFile,
  canWriteFile,
  canManagePermissions,
  canGrantTo,
};
