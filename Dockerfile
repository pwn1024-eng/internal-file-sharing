# ==========================================
# Multi-stage Dockerfile for Secure File Sharing
# Ports: 100 (HTTPS frontend/API proxy)
# ==========================================

# --- Stage 1: Build the React SPA Frontend ---
FROM node:22-bookworm-slim AS frontend-builder
WORKDIR /build

COPY frontend/package*.json ./
RUN npm install

COPY frontend/ ./
RUN npm run build

# --- Stage 2: Unified Production Container ---
FROM node:22-bookworm-slim

# Install Nginx, build essentials (for native addons like better-sqlite3), and curl
RUN apt-get update && apt-get install -y --no-install-recommends \
    nginx=1.22.1-9+deb12u12 \
    python3 \
    make \
    g++ \
    curl \
    openssl \
    ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app/backend

# Install backend dependencies (compiling better-sqlite3 for Linux)
COPY backend/package*.json ./
RUN npm install --omit=dev

# Copy backend source code
COPY backend/ ./

# Copy compiled frontend assets from Stage 1
WORKDIR /app
COPY --from=frontend-builder /build/dist /app/frontend/dist

# Copy Nginx configuration and entrypoint script
COPY nginx.conf /etc/nginx/nginx.conf
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN sed -i 's/\r$//' /app/docker-entrypoint.sh && chmod +x /app/docker-entrypoint.sh

# Environment variables
ENV NODE_ENV=production \
    PORT=101 \
    DB_PATH=/app/backend/data/app.db \
    STORAGE_ROOT=/app/backend/storage \
    MAX_FILE_MB=10240 \
    ADMIN_USERNAME=admin \
    ADMIN_EMAIL=admin@company.local

# Volume mounts for persistence
VOLUME ["/app/backend/data", "/app/backend/storage"]

# Expose the HTTPS application; backend port 101 stays internal
EXPOSE 100

# Healthcheck
HEALTHCHECK --interval=20s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -f http://127.0.0.1:101/api/health && curl -kf https://127.0.0.1:100/ || exit 1

ENTRYPOINT ["/bin/bash", "/app/docker-entrypoint.sh"]
