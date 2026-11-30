# Tablet setup (Samsung Galaxy Tab A 8.0, Android 9, 32-bit)

The tablet is `armeabi-v7a`, so it runs **FreeLLMAPI only** (Magpie is 64-bit-only and stays on the Mac).

1. Install Termux, Termux:API and Termux:Boot from F-Droid; open Termux:Boot once.
2. Battery: disable optimisation for Termux and Termux:Boot; add Termux to "never sleeping apps".
3. Install Tailscale on tablet and Mac (same account).
4. Initial access over USB: enable USB debugging, use `adb` to start Termux and `sshd` (port 8022),
   then install an SSH key for Termux. After setup, USB debugging can be turned off.
5. On the Mac (same Wi-Fi): `scripts/make-bundle.sh` — encrypts the keys + a pre-built FreeLLMAPI with
   a passphrase and serves it at `<mac-lan-ip>`; it prints the command to run in Termux.
6. In Termux run the printed command (`scripts/phone-setup.sh`): installs Node 22, sets up a runit
   service `freellmapi` (512 MB cap, restart on crash) and a Termux:Boot hook.
7. Use: `http://<tablet-tailscale-ip>:3001/v1` with the unified key from the dashboard. Add it to Magpie
   as the last fallback provider in every role.
8. Keep in sync from the Mac: `TABLET_IP=<tablet-tailscale-ip> aigw sync-tablet`.

In Termux: `sv status freellmapi; sv restart freellmapi; tail -f ~/ai-gateway/logs/freellmapi.log`.
Keep the tablet off public Wi-Fi (the dashboard is reachable on the LAN, login required).
