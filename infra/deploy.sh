#!/usr/bin/env bash
# Deploy from a laptop: build the React pages here (never on the VM), copy, install, reload.
# Usage:  VM=lostpoint-vm ZONE=us-central1-a infra/deploy.sh
# Needs: gcloud signed in to the project, Node 20, and a clean commit (deploys git HEAD).
# Uses rsync over SSH when RSYNC_HOST (user@ip) is set; otherwise gcloud compute scp (works in Git Bash).
set -euo pipefail

VM="${VM:-lostpoint-vm}"
ZONE="${ZONE:-us-central1-a}"
APP_DIR=/opt/lostpoint
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [ -n "$(git status --porcelain)" ]; then
  echo "Commit or stash your changes first (deploy ships git HEAD)." >&2
  exit 1
fi

echo "==> Build web/ locally"
(cd web && npm ci --no-audit --no-fund && npm run build)

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
git archive HEAD | tar -x -C "$STAGE"
rm -rf "$STAGE/web/src" "$STAGE/web/node_modules"
cp -r web/dist "$STAGE/web/dist"

REMOTE_STEPS="set -e
sudo chown -R lostpoint:lostpoint $APP_DIR
cd $APP_DIR/server && sudo -u lostpoint npm ci --omit=dev --no-audit --no-fund
sudo cp $APP_DIR/infra/Caddyfile /etc/caddy/Caddyfile && sudo systemctl reload caddy
sudo -u lostpoint bash -lc 'cd $APP_DIR && (pm2 reload infra/ecosystem.config.cjs --update-env || pm2 start infra/ecosystem.config.cjs) && pm2 save'
n=0; until curl -fs localhost:8080/api/health; do n=\$((n+1)); if [ \$n -ge 20 ]; then echo 'health check failed after 20 s'; exit 1; fi; sleep 1; done; echo"

if [ -n "${RSYNC_HOST:-}" ]; then
  echo "==> rsync to $RSYNC_HOST"
  rsync -az --delete --exclude node_modules --exclude .env --exclude tmp "$STAGE/" "$RSYNC_HOST:$APP_DIR/"
  ssh "$RSYNC_HOST" "$REMOTE_STEPS"
else
  echo "==> Copy to $VM ($ZONE) with gcloud"
  tar -czf "$STAGE.tgz" -C "$STAGE" .
  gcloud compute scp "$STAGE.tgz" "$VM:/tmp/lostpoint.tgz" --zone "$ZONE"
  rm -f "$STAGE.tgz"
  # Keep server/.env, server/node_modules and server/tmp (spending-cap counters); replace the rest.
  gcloud compute ssh "$VM" --zone "$ZONE" --command "set -e
sudo mkdir -p $APP_DIR
sudo find $APP_DIR -mindepth 1 -maxdepth 1 ! -name server -exec rm -rf {} +
sudo find $APP_DIR/server -mindepth 1 -maxdepth 1 ! -name .env ! -name node_modules ! -name tmp -exec rm -rf {} + 2>/dev/null || true
sudo tar -xzf /tmp/lostpoint.tgz -C $APP_DIR && rm /tmp/lostpoint.tgz
$REMOTE_STEPS"
fi

echo "==> Deployed $(git rev-parse --short HEAD)"
