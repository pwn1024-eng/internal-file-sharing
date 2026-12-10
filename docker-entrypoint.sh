#!/bin/bash
set -e

echo "========================================="
echo " Starting Secure File Sharing Container  "
echo " HTTPS Frontend Port: 100 | Internal Backend Port: 101"
echo "========================================="

# Ensure persistence directories exist
mkdir -p /app/backend/data /app/backend/storage /etc/nginx/certs

TLS_HOST=${TLS_HOST:-192.168.0.12}
if [[ ! -s /etc/nginx/certs/server.crt || ! -s /etc/nginx/certs/server.key ]]; then
    if [[ "$TLS_HOST" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
        TLS_SAN="IP:$TLS_HOST"
    elif [[ "$TLS_HOST" =~ ^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$ ]]; then
        TLS_SAN="DNS:$TLS_HOST"
    else
        echo "TLS_HOST must be an IPv4 address or DNS hostname." >&2
        exit 1
    fi

    echo "Generating a self-signed HTTPS certificate for $TLS_HOST..."
    openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 825 \
        -keyout /etc/nginx/certs/server.key \
        -out /etc/nginx/certs/server.crt \
        -subj "/CN=$TLS_HOST" \
        -addext "subjectAltName=$TLS_SAN" \
        -addext "basicConstraints=critical,CA:FALSE" \
        -addext "keyUsage=critical,digitalSignature,keyEncipherment" \
        -addext "extendedKeyUsage=serverAuth"
    chmod 600 /etc/nginx/certs/server.key
    chmod 644 /etc/nginx/certs/server.crt
fi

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
