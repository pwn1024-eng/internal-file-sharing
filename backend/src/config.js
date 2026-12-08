const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

module.exports = {
  PORT: Number(process.env.PORT || 1213),
  JWT_SECRET: process.env.JWT_SECRET || 'dev-secret-change-me',
  JWT_EXPIRES: process.env.JWT_EXPIRES || '8h',
  FILE_ENCRYPTION_KEY: process.env.FILE_ENCRYPTION_KEY || '',
  STORAGE_ROOT: path.resolve(__dirname, '..', process.env.STORAGE_ROOT || './storage'),
  DB_PATH: path.resolve(__dirname, '..', process.env.DB_PATH || './data/app.db'),
  MAX_FILE_MB: Number(process.env.MAX_FILE_MB || 10240),
  CLIENT_ORIGINS: (process.env.CLIENT_ORIGINS || 'http://localhost:5173')
    .split(',').map(s => s.trim()).filter(Boolean),
};
