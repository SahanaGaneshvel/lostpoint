#!/usr/bin/env bash
# One-time setup of the LostPoint VM (Ubuntu LTS, e2-micro, 1 GB RAM).
# Run ON THE VM as a sudo user:   sudo bash setup-vm.sh <hostname>
# Example hostname: 34-123-45-67.sslip.io  (your static IP with dashes + .sslip.io)
# Safe to run twice.
set -euo pipefail

HOST="${1:?usage: sudo bash setup-vm.sh <ip-with-dashes>.sslip.io}"
APP_DIR=/opt/lostpoint
APP_USER=lostpoint

echo "==> 1 GB swap (e2-micro has only 1 GB RAM)"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 1G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10
  grep -q 'vm.swappiness' /etc/sysctl.conf || echo 'vm.swappiness=10' >> /etc/sysctl.conf
fi

echo "==> Base packages"
apt-get update -y
apt-get install -y ca-certificates curl gnupg debian-keyring debian-archive-keyring apt-transport-https

echo "==> Node.js 20 (NodeSource)"
if ! node --version 2>/dev/null | grep -q '^v20'; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi

echo "==> PM2"
npm install -g pm2@5

echo "==> Caddy (official apt repo)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

echo "==> LibreOffice (PowerPoint -> PDF) and fonts for Tamil/Hindi"
command -v soffice >/dev/null || apt-get install -y --no-install-recommends libreoffice-impress libreoffice-core fonts-noto-core fonts-dejavu-core

echo "==> App user and folder"
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --shell /bin/bash "$APP_USER"
mkdir -p "$APP_DIR"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

echo "==> Caddy site for $HOST"
mkdir -p /etc/caddy
echo "LP_HOST=$HOST" > /etc/default/caddy-lostpoint
if [ -f "$APP_DIR/infra/Caddyfile" ]; then
  cp "$APP_DIR/infra/Caddyfile" /etc/caddy/Caddyfile
fi
mkdir -p /etc/systemd/system/caddy.service.d
cat > /etc/systemd/system/caddy.service.d/lostpoint.conf <<EOF
[Service]
EnvironmentFile=/etc/default/caddy-lostpoint
EOF
systemctl daemon-reload
systemctl enable caddy
systemctl restart caddy || true

echo "==> PM2 starts on boot as $APP_USER"
env PATH="$PATH:/usr/bin" pm2 startup systemd -u "$APP_USER" --hp "/home/$APP_USER" >/dev/null

cat <<EOF

Done. Next:
  1. From your laptop: infra/deploy.sh  (copies the app to $APP_DIR and starts it)
  2. Create $APP_DIR/server/.env on the VM (see .env.example; NODE_ENV=production).
  3. Check https://$HOST/api/health from a phone.

Firewall: only tcp:80 and tcp:443 need to be open (see infra/GCLOUD.md). Port 8080 stays private;
Node listens on it and Caddy proxies to it.
EOF
