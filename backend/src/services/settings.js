const db = require('../db');

const getSetting = (key) => {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key);
  if (!row) throw new Error(`Missing application setting: ${key}`);
  return row.value;
};

const isCrossTeamSharingEnabled = () => {
  const value = getSetting('cross_team_sharing_enabled');
  if (!['true', 'false'].includes(value)) throw new Error('Invalid cross-team sharing setting');
  return value === 'true';
};

const isGroupWideAccessEnabled = () => {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'group_wide_access_enabled'").get();
  if (!row) return true;
  if (!['true', 'false'].includes(row.value)) throw new Error('Invalid group-wide access setting');
  return row.value === 'true';
};

const getUserStorageLimitBytes = (userId) => {
  if (userId !== undefined) {
    const user = db.prepare('SELECT storage_limit_bytes FROM users WHERE id = ?').get(userId);
    if (user?.storage_limit_bytes !== null && user?.storage_limit_bytes !== undefined) {
      const userLimit = Number(user.storage_limit_bytes);
      if (Number.isSafeInteger(userLimit) && userLimit >= 0) return userLimit;
    }
  }
  const value = Number(getSetting('user_storage_limit_bytes'));
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid user storage limit setting');
  return value;
};

function getSettings() {
  return {
    crossTeamSharingEnabled: isCrossTeamSharingEnabled(),
    groupWideAccessEnabled: isGroupWideAccessEnabled(),
    userStorageLimitBytes: getUserStorageLimitBytes(),
  };
}

module.exports = {
  getSetting,
  isCrossTeamSharingEnabled,
  isGroupWideAccessEnabled,
  getUserStorageLimitBytes,
  getSettings,
};
