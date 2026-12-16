#!/usr/bin/env bash
# Puts the committed code (HEAD) live as the always-on site on 127.0.0.1:8210 (run as root, from the repo).
#
#   scripts/deploy.sh --install   first time: makes the service user, /etc/architecture_software.env and the service
#   scripts/deploy.sh             every later change
#
# Only committed code goes live; uncommitted edits stay in the working tree. New migrations run first.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=/opt/architecture_software
SVC=architecture_software
ENV_FILE=/etc/architecture_software.env
PORT=8210
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }

if [ "${1:-}" = "--install" ]; then
  id "$SVC" >/dev/null 2>&1 || useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$SVC"
  if [ ! -f "$ENV_FILE" ]; then
    url=$(grep -E '^DATABASE_URL=' .env | head -1)
    [ -n "$url" ] || { echo "no DATABASE_URL in .env"; exit 1; }
    (umask 077; printf '%s\nWEB_PORT=%s\nUPLOADS_DIR=/var/lib/architecture_software/uploads\n' "$url" "$PORT" > "$ENV_FILE")
    chmod 600 "$ENV_FILE"
  fi
  install -m 644 deploy/architecture_software.service /etc/systemd/system/architecture_software.service
  systemctl daemon-reload
  systemctl enable "$SVC" >/dev/null
fi

sha=$(git rev-parse --short HEAD)
[ -z "$(git status --porcelain)" ] || echo "note: uncommitted changes are not deployed, only $sha"
rel="$ROOT/releases/$(date +%Y%m%d-%H%M%S)-$sha"
mkdir -p "$rel"
chmod 755 "$ROOT" "$ROOT/releases"
git archive HEAD | tar -x -C "$rel"
cp -a node_modules "$rel/"
(cd "$rel" && ./node_modules/.bin/tailwindcss -i web/styles.css -o web/public/app.css --minify 2>/dev/null && npm run --silent client && npm run --silent app)
echo "$sha" > "$rel/VERSION"
chown -R root:root "$rel" && chmod -R a+rX,go-w "$rel"

node --env-file="$ENV_FILE" "$rel/scripts/migrate.ts"
ln -sfn "$rel" "$ROOT/current"
systemctl restart "$SVC"
for _ in 1 2 3 4 5 6 7 8 9 10; do
  sleep 1
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/robots.txt"; then echo "live: $sha on 127.0.0.1:$PORT"; break; fi
done
curl -fsS -o /dev/null "http://127.0.0.1:$PORT/robots.txt" || { echo "not answering: journalctl -u $SVC -n 40"; exit 1; }

# Keep the five newest releases.
ls -1dt "$ROOT"/releases/* | tail -n +6 | xargs -r rm -rf --
