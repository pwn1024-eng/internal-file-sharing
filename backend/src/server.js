const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { PORT, CLIENT_ORIGINS } = require('./config');
require('./db');

const app = express();
const allowedOrigins = new Set(CLIENT_ORIGINS);
app.set('trust proxy', 1);
app.use(helmet({ 
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: false,
}));
app.use(cors({
  origin: (origin, callback) => {
    // Same-origin requests have no Origin header. Cross-origin requests must
    // be explicitly listed in CLIENT_ORIGINS to avoid exposing the API.
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin']
}));
app.options('*', cors());
app.use(express.json({ limit: '1mb' }));

app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, max: 100 }), require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/teams', require('./routes/teams'));
app.use('/api/folders', require('./routes/folders'));
app.use('/api/files', require('./routes/files'));
app.use('/api/policies', require('./routes/policies'));
app.use('/api/settings', require('./routes/settings'));
app.use('/api/activity', require('./routes/activity'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/chat', require('./routes/chat'));

app.get('/api/health', (req, res) => res.json({ ok: true }));

// Production: serve the built React app from the same server
const dist = path.resolve(__dirname, '../../frontend/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, {
    etag: true,
    setHeaders: (res, filePath) => {
      if (path.basename(filePath) === 'index.html') {
        res.setHeader('Cache-Control', 'no-cache');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  }));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, req, res, next) => {
  console.error(err);
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File too large' });
  if (err.code === 'LIMIT_FILE_COUNT') return res.status(413).json({ error: 'Too many files in one upload' });
  const status = Number(err.status);
  if (status >= 400 && status < 500) return res.status(status).json({ error: err.message });
  res.status(500).json({ error: 'Something went wrong' });
});

const server = http.createServer(app);
server.requestTimeout = 24 * 60 * 60 * 1000;
server.headersTimeout = 0;
server.keepAliveTimeout = 65000;
server.on('connection', (socket) => socket.setNoDelay(true));
server.listen(PORT, '0.0.0.0', () => console.log(`File share backend on http://0.0.0.0:${PORT}`));
