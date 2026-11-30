#!/data/data/com.termux/files/usr/bin/bash
# Android (Termux) always-on AI gateway. Run in Termux (from F-Droid), same Wi-Fi as the Mac:
#   bash phone-setup.sh http://<mac-ip>:8765
# 64-bit device: FreeLLMAPI + Magpie.  32-bit device: FreeLLMAPI only (Magpie is 64-bit only).
# Both start at boot (Termux:Boot) and restart if they crash (termux-services).
set -euo pipefail
SRC="${1:?usage: bash phone-setup.sh http://<mac-ip>:8765}"
GW="$HOME/ai-gateway"; SV="$PREFIX/var/service"
say() { printf '\n\033[1;32m==>\033[0m %s\n' "$*"; }

ARCH="$(dpkg --print-architecture)"
case "$ARCH" in
  aarch64) WITH_MAGPIE=0; say "64-bit Android: installing FreeLLMAPI (Magpie not bundled)" ;;
  arm)     WITH_MAGPIE=0; say "32-bit Android: installing FreeLLMAPI only (Magpie needs 64-bit)" ;;
  *)       echo "Unsupported architecture: $ARCH"; exit 1 ;;
esac

say "Packages"
pkg update -y && pkg upgrade -y
pkg install -y nodejs-lts openssl-tool sqlite termux-services termux-api curl
node -e 'const [a,b]=process.versions.node.split(".").map(Number); if(a<22||(a===22&&b<13)){console.error("Node 22.13+ needed (node:sqlite)");process.exit(1)}'

say "Downloading from the Mac"
mkdir -p "$GW/data" "$GW/logs" "$GW/src"; chmod 700 "$GW" "$GW/data"
curl -fsSL "$SRC/bundle.enc" -o "$GW/bundle.enc"
curl -fsSL "$SRC/freellmapi-built.tgz" | tar -C "$GW/src" -xzf -
[ "$WITH_MAGPIE" = 1 ] && curl -fsSL "$SRC/magpie-android-arm64" -o "$PREFIX/bin/magpie" && chmod 755 "$PREFIX/bin/magpie"

say "Decrypting bundle (type the BUNDLE passphrase)"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in "$GW/bundle.enc" | tar -C "$GW" -xzf -
rm -f "$GW/bundle.enc"
mv "$GW/freeapi.db" "$GW/data/freeapi.db"
chmod 600 "$GW/secrets.env" "$GW/data/freeapi.db"

say "FreeLLMAPI runtime packages (already built on the Mac)"
cd "$GW/src/freellmapi"
npm install --omit=dev --no-audit --no-fund || true   # optional better-sqlite3 fails on Android: harmless
test -f server/dist/index.js

# 64-bit: Magpie is the only thing other devices reach; FreeLLMAPI stays on 127.0.0.1.
# 32-bit: no Magpie, so FreeLLMAPI listens on all interfaces (needs its unified key; dashboard needs login).
FL_HOST=127.0.0.1; [ "$WITH_MAGPIE" = 0 ] && FL_HOST=0.0.0.0

say "Services (restart on crash)"
mkdir -p "$SV/freellmapi"
cat > "$SV/freellmapi/run" <<EOF
#!$PREFIX/bin/sh
set -a; . "$GW/secrets.env"; set +a
export NODE_ENV=production PORT=3001 HOST=$FL_HOST
export FREEAPI_DB_PATH="$GW/data/freeapi.db" FREEAPI_CONFIG_PATH="$GW/freellmapi-config.json"
cd "$GW/src/freellmapi"
exec node --max-old-space-size=512 server/dist/index.js >>"$GW/logs/freellmapi.log" 2>&1
EOF
chmod 700 "$SV/freellmapi/run"; sv-enable freellmapi; sv up freellmapi

if [ "$WITH_MAGPIE" = 1 ]; then
  say "Magpie settings (type the MAGPIE passphrase)"
  magpie restore --no-agents --no-library "$GW/magpie.backup"
  magpie provider set freellmapi url=http://127.0.0.1:3001/v1 >/dev/null
  grep -q '^MAGPIE_WEB_KEY=' "$GW/secrets.env" || echo "MAGPIE_WEB_KEY=$(openssl rand -hex 16)" >> "$GW/secrets.env"
  mkdir -p "$SV/magpie"
  cat > "$SV/magpie/run" <<EOF
#!$PREFIX/bin/sh
set -a; . "$GW/secrets.env"; set +a
export MAGPIE_ADDR=0.0.0.0:3425
exec magpie web --lan --addr 0.0.0.0:3430 --no-open >>"$GW/logs/magpie.log" 2>&1
EOF
  chmod 700 "$SV/magpie/run"; sv-enable magpie; sv up magpie
fi
rm -f "$GW/magpie.backup"

say "Start at boot (Termux:Boot) + stay awake"
mkdir -p "$HOME/.termux/boot"
printf '#!%s/bin/sh\ntermux-wake-lock\n. %s/etc/profile\n' "$PREFIX" "$PREFIX" > "$HOME/.termux/boot/start-ai-gateway"
chmod 700 "$HOME/.termux/boot/start-ai-gateway"
termux-wake-lock

say "Checking"
for i in $(seq 1 40); do curl -fsS -m 3 http://127.0.0.1:3001/api/ping >/dev/null 2>&1 && break; sleep 3; done
curl -fsS -m 3 http://127.0.0.1:3001/api/ping >/dev/null && echo "FreeLLMAPI up" || echo "FreeLLMAPI DOWN: tail $GW/logs/freellmapi.log"
if [ "$WITH_MAGPIE" = 1 ]; then
  sleep 5; curl -sS -m 5 -o /dev/null -w "Magpie gateway HTTP %{http_code}\n" http://127.0.0.1:3425/v1/models || true
  magpie gateway-key add remote 2>/dev/null | tail -1 > "$GW/gateway-key.txt"; chmod 600 "$GW/gateway-key.txt"
  cat <<EOF

  Done (FreeLLMAPI + Magpie).
  Over Tailscale:  gateway  http://<tablet-tailscale-ip>:3425/v1   key: cat $GW/gateway-key.txt
                   panel    http://<tablet-tailscale-ip>:3430      login: grep MAGPIE_WEB_KEY $GW/secrets.env
  On the tablet:   FreeLLMAPI dashboard http://127.0.0.1:3001
EOF
else
  cat <<EOF

  Done (FreeLLMAPI only — 32-bit tablet).
  Over Tailscale:  API        http://<tablet-tailscale-ip>:3001/v1   key: the unified key (dashboard header)
                   dashboard  http://<tablet-tailscale-ip>:3001      (your FreeLLMAPI login)
  Models: claude-opus-4-5 / claude-sonnet-4-5 / claude-haiku-4-5 = top / mid / small free tiers, fusion = review panel.
EOF
fi
cat <<EOF
  Status: sv status freellmapi$( [ "$WITH_MAGPIE" = 1 ] && echo " magpie")    Logs: tail -f $GW/logs/*.log
  Samsung: Settings → Battery → Background usage limits → Never sleeping apps → add Termux.
EOF
