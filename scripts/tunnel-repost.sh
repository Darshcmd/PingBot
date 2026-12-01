#!/data/data/com.termux/files/usr/bin/sh
# runit service: re-posts the current tunnel address every 30 minutes (ntfy keeps messages for 12 hours).
exec 2>&1
while true; do
  sleep 1800
  [ -f ~/ai-gateway/phone/.tunnel-url ] && curl -s -m 20 -d "$(cat ~/ai-gateway/phone/.tunnel-url)" "https://ntfy.sh/$(cat ~/ai-gateway/phone/.tunnel-topic)" >/dev/null
done
