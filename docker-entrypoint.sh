#!/bin/bash
set -e

echo "========================================="
echo " Starting Secure File Sharing Container  "
echo " HTTPS Frontend Port: 100 | Internal Backend Port: 101"
echo "========================================="

# Ensure persistence directories exist
mkdir -p /app/backend/data /app/backend/storage

cd /app/backend

# Seed database with initial admin and starter teams if not already done
echo "[1/3] Checking database & seeding admin account..."
node src/seed.js

# Start backend service
echo "[2/3] Starting backend Express service on port 101..."
node src/server.js &
BACKEND_PID=$!

# Start Nginx service
echo "[3/3] Starting Nginx HTTPS reverse proxy on port 100..."
nginx -g "daemon off;" &
NGINX_PID=$!

cleanup() {
    echo "Gracefully shutting down services..."
    kill -TERM "$BACKEND_PID" "$NGINX_PID" 2>/dev/null || true
    wait "$BACKEND_PID" 2>/dev/null || true
    wait "$NGINX_PID" 2>/dev/null || true
    echo "All services stopped."
    exit 0
}

trap cleanup SIGTERM SIGINT

wait -n "$BACKEND_PID" "$NGINX_PID"
EXIT_STATUS=$?
cleanup
exit $EXIT_STATUS
