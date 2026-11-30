#!/bin/zsh
# Run on the Mac, in your own terminal (it asks for passphrases):
#   ~/ai-gateway/phone/make-bundle.sh
# 1. Packs your FreeLLMAPI keys DB, its encryption key, the provider order and a Magpie
#    backup into ONE file encrypted with a passphrase you choose.
# 2. Serves that file + the Android Magpie binary + phone-setup.sh on your Wi-Fi so the
#    phone can download them. Press Ctrl-C when the phone has finished downloading.
set -eu
GW="$HOME/ai-gateway"; OUT="$GW/phone/out"; WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
rm -rf "$OUT"; mkdir -p "$OUT"; chmod 700 "$OUT"

# The SM-T385 tablet is 32-bit (armv7l): it runs FreeLLMAPI only, so no Magpie backup is sent.
echo "==> FreeLLMAPI snapshot"
sqlite3 "$GW/data/freeapi.db" ".backup '$WORK/freeapi.db'"
cp "$GW/secrets.env" "$GW/freellmapi-config.json" "$GW/make-order.py" "$WORK/"

echo "==> Encrypting bundle. Choose a bundle passphrase (you'll type it on the phone):"
tar -C "$WORK" -czf - freeapi.db secrets.env freellmapi-config.json make-order.py |
  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -out "$OUT/bundle.enc"

echo "==> Pre-built FreeLLMAPI (so the tablet doesn't have to compile it)"
tar -C "$GW/src" --exclude node_modules --exclude .git -czf "$OUT/freellmapi-built.tgz" freellmapi

cp "$GW/phone/phone-setup.sh" "$OUT/"
chmod 600 "$OUT"/*

IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1)"
cat <<EOF

==> Ready. On the phone, in Termux (same Wi-Fi), run:

    curl -fsSLO http://$IP:8765/phone-setup.sh && bash phone-setup.sh http://$IP:8765

Serving $OUT on http://$IP:8765 — press Ctrl-C after the phone has downloaded everything.
EOF
cd "$OUT" && /usr/bin/python3 -m http.server 8765 --bind "$IP"
