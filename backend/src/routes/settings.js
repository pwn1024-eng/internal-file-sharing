const express = require('express');
const db = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const { getSettings } = require('../services/settings');
const { audit } = require('../services/audit');

const router = express.Router();
router.use(auth, requireRole('admin', 'super_admin'));

router.get('/', (req, res) => res.json(getSettings()));

router.put('/', (req, res) => {
  const { crossTeamSharingEnabled, userStorageLimitBytes } = req.body || {};
  if (typeof crossTeamSharingEnabled !== 'boolean') {
    return res.status(400).json({ error: 'crossTeamSharingEnabled must be a boolean' });
  }
  if (!Number.isSafeInteger(userStorageLimitBytes) || userStorageLimitBytes < 0) {
    return res.status(400).json({ error: 'userStorageLimitBytes must be a non-negative safe integer' });
  }

  const update = db.transaction(() => {
    db.prepare(`INSERT INTO app_settings (key, value) VALUES ('cross_team_sharing_enabled', ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(String(crossTeamSharingEnabled));
    db.prepare(`INSERT INTO app_settings (key, value) VALUES ('user_storage_limit_bytes', ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(String(userStorageLimitBytes));
  });
  update();

  audit(req.user.id, 'settings.update', JSON.stringify({
    crossTeamSharingEnabled,
    userStorageLimitBytes,
  }));
  res.json(getSettings());
});

module.exports = router;
