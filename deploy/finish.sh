#!/usr/bin/env bash
set -euo pipefail
cd /opt/gexabit

[ -f .env ] || cp .env.example .env
for k in ADMIN_TOKEN SESSION_KEY GUEST_KEY PASS_PEPPER; do
  grep -qE "^$k=(change-me)?$" .env && sed -i "s|^$k=.*|$k=$(openssl rand -hex 32)|" .env
done
grep -q '^BREVO_API_KEY=$' .env && echo "ВНИМАНИЕ: BREVO_API_KEY пуст — коды только в логе"
grep -q '^ALLOW_FAKE_DOMAINS=' .env || echo 'ALLOW_FAKE_DOMAINS=1' >> .env
[ -f public/index.html ] && sed -i 's/Meridian/GexaBit/g; s/meridian/gexabit/g' public/index.html
[ -f tools/fix-index.js ] && node tools/fix-index.js || true

npm install --omit=dev
node tools/migrate-v2.js
chown -R gexa:gexa /opt/gexabit
chmod 600 .env

cp deploy/gx_proxy /etc/nginx/gx_proxy
cp deploy/gexabit.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now gexabit
sleep 2
systemctl is-active --quiet gexabit || { journalctl -u gexabit -n 40 --no-pager; exit 1; }

cp deploy/nginx.conf /etc/nginx/sites-available/gexabit
ln -sf /etc/nginx/sites-available/gexabit /etc/nginx/sites-enabled/gexabit
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

ufw allow OpenSSH && ufw allow 'Nginx Full' && ufw --force enable
systemctl enable --now fail2ban

certbot --nginx -d gexabit.com -d www.gexabit.com --non-interactive --agree-tos -m admin@gexabit.com --redirect
systemctl reload nginx
echo "готово: https://gexabit.com"