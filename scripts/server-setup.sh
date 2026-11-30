#!/usr/bin/env bash
# Docker-free, always-on setup for FreeLLMAPI + Magpie on an Ubuntu server.
# Phone/laptop access goes through Tailscale (private network): nothing is opened
# to the public internet, no domain or HTTPS certificate needed.
#
# Run on the server as a sudo-capable user:   bash setup-no-docker.sh
# Re-running is safe.
set -euo pipefail

APP_USER="$(id -un)"
APP_HOME="$HOME"
FREELLM_DIR="$APP_HOME/freellmapi"
SECRETS="$APP_HOME/.ai-gateway.env"

say() { printf '\n\033[1;32m==>\033[0m %s\n' "$*"; }

# 1. Base packages + Node.js 20+ ---------------------------------------------
say "Installing base packages and Node.js"
sudo apt-get update -y
sudo apt-get install -y git curl ca-certificates openssl ufw
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

# 2. Secrets (generated once, kept on re-runs) --------------------------------
if [ ! -f "$SECRETS" ]; then
  umask 077
  cat > "$SECRETS" <<EOF
ENCRYPTION_KEY=$(openssl rand -hex 32)
MAGPIE_WEB_KEY=$(openssl rand -hex 16)
EOF
  umask 022
  say "Generated secrets in $SECRETS (back this file up)"
fi

# 3. FreeLLMAPI (no Docker) ---------------------------------------------------
say "Installing FreeLLMAPI"
if [ -d "$FREELLM_DIR/.git" ]; then git -C "$FREELLM_DIR" pull --ff-only
else git clone https://github.com/tashfeenahmed/freellmapi.git "$FREELLM_DIR"; fi
( cd "$FREELLM_DIR" && npm install && npm run build )

sudo tee /etc/systemd/system/freellmapi.service >/dev/null <<EOF
[Unit]
Description=FreeLLMAPI (free-tier LLM aggregator)
After=network-online.target
Wants=network-online.target

[Service]
User=$APP_USER
WorkingDirectory=$FREELLM_DIR
EnvironmentFile=$SECRETS
Environment=PORT=3001
Environment=NODE_ENV=production
ExecStart=$(command -v node) server/dist/index.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

# 4. Magpie (no Docker) -------------------------------------------------------
# NOTE: this runs Magpie's official installer, which was not reviewed here.
say "Installing Magpie"
if ! command -v magpie >/dev/null; then
  curl -fsSL https://usemagpie.ai/install.sh | sh
  export PATH="$HOME/.local/bin:$HOME/bin:$PATH"
fi
MAGPIE_BIN="$(command -v magpie)"

sudo tee /etc/systemd/system/magpie.service >/dev/null <<EOF
[Unit]
Description=Magpie model gateway + web panel
After=network-online.target freellmapi.service
Wants=network-online.target

[Service]
User=$APP_USER
EnvironmentFile=$SECRETS
ExecStart=$MAGPIE_BIN web --addr 127.0.0.1:3430 --no-open
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now freellmapi magpie

# 5. Tailscale: private access from your phone and laptop ----------------------
say "Installing Tailscale"
command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up            # prints a login link: open it and sign in once

# HTTPS inside your tailnet only (not the public internet)
sudo tailscale serve --bg --https=443  http://127.0.0.1:3430   # Magpie panel
sudo tailscale serve --bg --https=8443 http://127.0.0.1:3001   # FreeLLMAPI dashboard
sudo tailscale serve --bg --https=3425 http://127.0.0.1:3425   # Magpie gateway (API)

# 6. Firewall: only SSH from outside; everything else via Tailscale ----------
sudo ufw allow OpenSSH
sudo ufw allow in on tailscale0
sudo ufw --force enable

NAME="$(tailscale status --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).Self.DNSName.replace(/\.$/,"")))')"
cat <<EOF

  Done. Both services start on boot and restart if they crash.

  From any device signed into your Tailscale account (phone included):
    Magpie panel      https://$NAME
    FreeLLMAPI        https://$NAME:8443
    Gateway for apps  https://$NAME:3425/v1

  Magpie web login key: grep MAGPIE_WEB_KEY $SECRETS
  Status:  systemctl status freellmapi magpie
  Logs:    journalctl -u magpie -u freellmapi -f
EOF
