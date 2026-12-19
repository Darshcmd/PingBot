#!/bin/bash
# Installs or updates Ping's browser on the VM (run as root). The browser binary is put in /opt/webber/chrome beforehand.
set -e
[ -x /opt/webber/chrome/chrome-headless-shell ]
install -m 644 -o root /tmp/webber.mjs /opt/webber/webber.mjs
[ -s /etc/webber.token ] || (umask 077; openssl rand -hex 32 > /etc/webber.token)
chown root:webber /etc/webber.token; chmod 640 /etc/webber.token
install -m 600 -o aigw -g aigw /etc/webber.token /home/app/.webber-token
cat > /usr/local/sbin/webber-firewall <<'F'
#!/bin/bash
# The browser user may reach the public internet and DNS only: not this server's services, the Azure metadata address or private networks.
U=$(id -u webber)
for T in iptables ip6tables; do
  $T -w -N WEBBER 2>/dev/null || $T -w -F WEBBER
  $T -w -C OUTPUT -m owner --uid-owner $U -j WEBBER 2>/dev/null || $T -w -I OUTPUT -m owner --uid-owner $U -j WEBBER
done
iptables -w -A WEBBER -o lo -p tcp --sport 3440 -m conntrack --ctstate ESTABLISHED -j RETURN
iptables -w -A WEBBER -d 127.0.0.53 -p udp --dport 53 -j RETURN
iptables -w -A WEBBER -d 127.0.0.53 -p tcp --dport 53 -j RETURN
for N in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16 168.63.129.16/32 224.0.0.0/3; do iptables -w -A WEBBER -d $N -j REJECT; done
ip6tables -w -A WEBBER -j REJECT
F
chmod 755 /usr/local/sbin/webber-firewall
cat > /etc/systemd/system/webber.service <<'S'
[Unit]
Description=Ping's shared browser
After=network-online.target
Wants=network-online.target
[Service]
User=webber
Environment=HOME=/home/webber WEBBER_TOKEN_FILE=/etc/webber.token
ExecStartPre=+/usr/local/sbin/webber-firewall
ExecStart=/usr/local/bin/node --max-old-space-size=96 /opt/webber/webber.mjs
Restart=always
RestartSec=5
MemoryHigh=420M
MemoryMax=560M
CPUWeight=40
OOMScoreAdjust=800
TasksMax=250
ProtectSystem=strict
ReadWritePaths=/home/webber
InaccessiblePaths=/home/app /etc/aigw.env
PrivateTmp=yes
TimeoutStopSec=15
[Install]
WantedBy=multi-user.target
S
systemctl daemon-reload; systemctl enable webber >/dev/null 2>&1; systemctl restart webber; sleep 1; systemctl is-active webber
