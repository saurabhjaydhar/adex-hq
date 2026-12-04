#!/bin/bash
# Adex HQ VPS setup (idempotent). Run as root after deploy.py has shipped the code:
#   ssh root@189.72.147.188 bash /opt/adex-hq/app/deploy/setup_vps.sh
# Creates user adexhq, /etc/adex-hq.env (Telegram copied from /etc/clip-robot.env), installs services
# (adexhq = HQ core, adexhq-ge = Growth Engine, adexhq-backup.timer), adds the Traefik route.
# Touches no other app (Clip Machine, TraderMindX, Creator Pulse, Coolify).
set -euo pipefail
BASE=/opt/adex-hq
ENVF=/etc/adex-hq.env
URL=https://hq.189-72-147-188.sslip.io

id adexhq >/dev/null 2>&1 || useradd --system --home "$BASE/home" --shell /usr/sbin/nologin adexhq
mkdir -p "$BASE/app" "$BASE/ge" "$BASE/data" "$BASE/backups" "$BASE/home"

if [ ! -f "$ENVF" ]; then
  umask 077
  {
    echo "TZ=Asia/Kolkata"
    echo "HQ_BIND=10.0.1.1"
    echo "HQ_PUBLIC_URL=$URL"
    echo "HQ_DB=$BASE/data/hq.sqlite"
    echo "HQ_BACKUPS=$BASE/backups"
    echo "GE_URL=http://127.0.0.1:18798"
    grep -E '^(TELEGRAM_BOT_TOKEN|TG_CHAT)=' /etc/clip-robot.env 2>/dev/null || true
  } > "$ENVF"
  chmod 600 "$ENVF"
  echo "created $ENVF"
fi

# Claude Code for the Growth Engine stages (same official installer as the other apps on this VPS)
if [ ! -x "$BASE/home/.local/bin/claude" ]; then
  chown -R adexhq:adexhq "$BASE/home"
  sudo -u adexhq -H env HOME="$BASE/home" bash -c 'curl -fsSL https://claude.ai/install.sh | bash' || \
    echo "!! Claude Code install failed — Growth Engine stages will not run until it is installed"
fi

# Headless browser for Growth Engine website snapshots (grab.py). Saurabh OK'd 4 Dec 2026.
# Debian: apt "chromium". Ubuntu's chromium is a snap (bad under systemd) → Google's official Chrome .deb instead.
if ! command -v chromium >/dev/null && ! command -v google-chrome >/dev/null && ! command -v google-chrome-stable >/dev/null; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq || true
  if apt-cache policy chromium 2>/dev/null | grep -q 'Candidate: [0-9]' && ! grep -qi ubuntu /etc/os-release; then
    apt-get install -y -qq chromium fonts-noto-core || echo "!! chromium install failed — website snapshots off"
  else
    curl -fsSL -o /tmp/google-chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && \
      apt-get install -y -qq /tmp/google-chrome.deb fonts-noto-core || echo "!! Chrome install failed — website snapshots off"
    rm -f /tmp/google-chrome.deb
  fi
fi
fc-list :lang=hi | grep -q . || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq fonts-noto-core || true  # Hindi pages

chown -R adexhq:adexhq "$BASE"
chmod 700 "$BASE/data" "$BASE/backups"
sudo -u adexhq env TZ=Asia/Kolkata HQ_DB="$BASE/data/hq.sqlite" python3 "$BASE/app/server/hq.py" init

for u in adexhq adexhq-ge adexhq-backup; do
  install -m 644 "$BASE/app/deploy/$u.service" "/etc/systemd/system/$u.service"
done
install -m 644 "$BASE/app/deploy/adexhq-backup.timer" /etc/systemd/system/adexhq-backup.timer
systemctl daemon-reload
systemctl enable --now adexhq-ge adexhq adexhq-backup.timer
systemctl restart adexhq-ge adexhq
install -m 644 "$BASE/app/deploy/traefik-adex-hq.yaml" /data/coolify/proxy/dynamic/adex-hq.yaml
install -m 644 "$BASE/app/deploy/logrotate-adex-hq" /etc/logrotate.d/adex-hq
sleep 3
systemctl is-active adexhq adexhq-ge adexhq-backup.timer
echo "HQ: $URL"
if ! sudo -u adexhq -H env HOME="$BASE/home" test -f "$BASE/home/.claude/.credentials.json"; then
  echo "!! Claude not logged in for adexhq yet (Growth Engine stages need it): see deploy.py claude-login"
fi
