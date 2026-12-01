#!/bin/sh
# Mac launchd job: keeps one SSH link to the tablet (direct over Tailscale, or through the Cloudflare
# tunnel) and lends the tablet this Mac's AI gateway at the tablet's own 127.0.0.1:3425.
CFG="$HOME/ai-gateway/ping/.tablet-ssh-config"
while true; do
  [ -f "$CFG" ] && ssh -F "$CFG" -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 \
    -R 127.0.0.1:3425:127.0.0.1:3425 pingtablet
  sleep 20
done
