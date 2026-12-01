#!/data/data/com.termux/files/usr/bin/sh
# runit service on the tablet: opens a Cloudflare quick tunnel to this tablet's SSH (key-only login)
# and posts the tunnel address to a private ntfy topic so the Mac can find it from any network.
exec 2>&1
TOPIC=$(cat ~/ai-gateway/phone/.tunnel-topic)
LOG=~/ai-gateway/logs/tunnel.log
[ -f "$LOG" ] && [ $(wc -c < "$LOG") -gt 1000000 ] && : > "$LOG"
cloudflared tunnel --no-autoupdate --url ssh://127.0.0.1:8022 2>&1 | while IFS= read -r l; do
  echo "$l" >> "$LOG"
  u=$(echo "$l" | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | head -1)
  if [ -n "$u" ]; then
    echo "$u" > ~/ai-gateway/phone/.tunnel-url
    curl -s -m 20 -d "$u" "https://ntfy.sh/$TOPIC" >/dev/null
  fi
done
sleep 15
