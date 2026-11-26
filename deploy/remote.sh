#!/bin/sh
# Runs on the server after scripts/deploy.mjs has unpacked a new build into this folder:
# installs packages when package-lock.json changed, (re)starts the game under pm2, waits for it.
set -e
cd "$(dirname "$0")/.."
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null

if [ ! -d node_modules ] || ! cmp -s package-lock.json .deployed-lock; then
  echo "[deploy] installing packages"
  npm ci --no-audit --no-fund
  cp package-lock.json .deployed-lock
fi

pm2 startOrReload deploy/ecosystem.config.cjs --update-env
pm2 save >/dev/null

health="http://127.0.0.1:${CITYRIDER_PORT:-3102}${CITYRIDER_BASE_PATH:-/cityrider}/health"
page="http://127.0.0.1:${CITYRIDER_PORT:-3102}${CITYRIDER_BASE_PATH:-/cityrider}"
for i in $(seq 1 30); do
  if curl -fs "$health" >/dev/null && [ "$(curl -s -o /dev/null -w '%{http_code}' "$page")" = 200 ]; then
    echo "[deploy] up: $page"
    exit 0
  fi
  sleep 1
done
echo "[deploy] the game did not answer at $page" >&2
pm2 logs --lines 20 --nostream cityrider-next cityrider-mp >&2 || true
exit 1
