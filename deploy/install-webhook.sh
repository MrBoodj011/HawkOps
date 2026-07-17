#!/usr/bin/env bash

set -euo pipefail
umask 077

app_dir="/opt/cybrense-hawk"
config_dir="/etc/cybrense-hawk"
state_dir="/var/lib/cybrense-hawk"
site_dir="${app_dir}/site"
service_file="/etc/systemd/system/hawk-webhook.service"
forced_installer="/usr/local/sbin/hawk-webhook-deploy"
snippet_file="/etc/nginx/snippets/hawk-webhook.conf"
site_file="/etc/nginx/sites-available/mail.cybrense.com"
include_line="    include /etc/nginx/snippets/hawk-webhook.conf;"
temporary_directory="$(mktemp -d)"
site_backup=""
snippet_backup=""

cleanup() {
  rm -rf "${temporary_directory}"
}
trap cleanup EXIT

tar -xzf - -C "${temporary_directory}"

for required_file in \
  "scripts/webhook.mjs" \
  "site/index.html" \
  "site/dashboard.html" \
  "site/styles.css" \
  "site/app.js" \
  "site/assets/hawk.png" \
  "site/assets/hero.png" \
  "deploy/hawk-webhook.service" \
  "deploy/nginx-hawk-webhook.conf" \
  "deploy/install-webhook.sh" \
  "secrets/private-key.pem" \
  "secrets/webhook.env"
do
  if [[ ! -f "${temporary_directory}/${required_file}" ]]; then
    echo "Missing deployment payload file: ${required_file}" >&2
    exit 1
  fi
done

if [[ ! -s "${temporary_directory}/secrets/private-key.pem" ]]; then
  echo "The GitHub App private key is empty." >&2
  exit 1
fi
if ! grep -Eq '^HAWK_APP_ID=.+$' \
  "${temporary_directory}/secrets/webhook.env"; then
  echo "The GitHub App ID is missing." >&2
  exit 1
fi
if ! grep -Eq '^HAWK_WEBHOOK_SECRET=.+$' \
  "${temporary_directory}/secrets/webhook.env"; then
  echo "The webhook signing secret is missing." >&2
  exit 1
fi
if ! grep -Eq '^HAWK_DASHBOARD_TOKEN=.+$' \
  "${temporary_directory}/secrets/webhook.env"; then
  echo "The dashboard snapshot token is missing." >&2
  exit 1
fi
if ! grep -Fq 'HAWK_SITE_ROOT=/opt/cybrense-hawk/site' \
  "${temporary_directory}/secrets/webhook.env"; then
  echo "The Hawk static site root is missing." >&2
  exit 1
fi

if ! id hawk-webhook >/dev/null 2>&1; then
  useradd \
    --system \
    --home-dir /nonexistent \
    --shell /usr/sbin/nologin \
    hawk-webhook
fi

if [[ -L "${app_dir}" ]]; then
  systemctl stop hawk-webhook.service >/dev/null 2>&1 || true
  unlink "${app_dir}"
fi
if [[ -L "${site_dir}" ]]; then
  unlink "${site_dir}"
fi

install -d -o root -g root -m 0755 "${app_dir}"
install -d -o root -g root -m 0755 "${app_dir}/scripts"
install -d -o hawk-webhook -g hawk-webhook -m 0750 "${state_dir}"
install -d -o root -g root -m 0755 "${site_dir}"
install -d -o root -g root -m 0755 "${site_dir}/assets"
install -d -o root -g root -m 0755 "${config_dir}"
install -o root -g root -m 0644 \
  "${temporary_directory}/scripts/webhook.mjs" \
  "${app_dir}/scripts/webhook.mjs"
find "${temporary_directory}/site" -type f -print0 |
  while IFS= read -r -d '' source_file; do
    relative_path="${source_file#"${temporary_directory}/site/"}"
    destination="${site_dir}/${relative_path}"
    install -d -o root -g root -m 0755 \
      "$(dirname "${destination}")"
    install -o root -g root -m 0644 \
      "${source_file}" "${destination}"
  done

for static_file in \
  "index.html" \
  "dashboard.html" \
  "privacy.html" \
  "support.html" \
  "styles.css" \
  "app.js" \
  "assets/hawk.png" \
  "assets/hero.png"
do
  if [[ ! -r "${site_dir}/${static_file}" ]]; then
    echo "Deployed static file is not readable: ${static_file}" >&2
    exit 1
  fi
  if ! runuser -u hawk-webhook -- test -r "${site_dir}/${static_file}"; then
    echo "Service user cannot read deployed static file: ${static_file}" >&2
    exit 1
  fi
done
install -o hawk-webhook -g hawk-webhook -m 0400 \
  "${temporary_directory}/secrets/private-key.pem" \
  "${config_dir}/private-key.pem"
install -o root -g root -m 0600 \
  "${temporary_directory}/secrets/webhook.env" \
  "${config_dir}/webhook.env"
install -o root -g root -m 0644 \
  "${temporary_directory}/deploy/hawk-webhook.service" \
  "${service_file}"

if [[ -f "${snippet_file}" ]]; then
  snippet_backup="${temporary_directory}/nginx-hawk-webhook.previous"
  cp "${snippet_file}" "${snippet_backup}"
fi
install -o root -g root -m 0644 \
  "${temporary_directory}/deploy/nginx-hawk-webhook.conf" \
  "${snippet_file}"

if ! grep -Fq "${include_line}" "${site_file}"; then
  site_backup="${temporary_directory}/mail.cybrense.com.previous"
  cp "${site_file}" "${site_backup}"
  awk -v include_line="${include_line}" '
    !inserted && /^    location \/ \{/ {
      print include_line
      print ""
      inserted = 1
    }
    { print }
  ' "${site_file}" > "${temporary_directory}/mail.cybrense.com.updated"
  install -o root -g root -m 0644 \
    "${temporary_directory}/mail.cybrense.com.updated" \
    "${site_file}"
fi

if ! nginx -t; then
  if [[ -n "${site_backup}" ]]; then
    cp "${site_backup}" "${site_file}"
  fi
  if [[ -n "${snippet_backup}" ]]; then
    cp "${snippet_backup}" "${snippet_file}"
  else
    rm -f "${snippet_file}"
  fi
  echo "Nginx validation failed; configuration was restored." >&2
  exit 1
fi

systemctl daemon-reload
systemctl enable --now hawk-webhook.service
systemctl restart hawk-webhook.service
nginx -s reload

for attempt in {1..10}; do
  if curl --fail --silent --show-error \
    http://127.0.0.1:8790/health >/dev/null &&
    curl --fail --silent --show-error \
      http://127.0.0.1:8790/ >/dev/null; then
    install -o root -g root -m 0755 \
      "${temporary_directory}/deploy/install-webhook.sh" \
      "${forced_installer}.new"
    mv -f "${forced_installer}.new" "${forced_installer}"
    echo "Hawk webhook deployment completed."
    exit 0
  fi
  sleep 1
done

echo "Hawk webhook health check failed." >&2
echo "Static site filesystem diagnostics:" >&2
stat -c '%A %U:%G %n' \
  "${app_dir}" \
  "${site_dir}" \
  "${site_dir}/index.html" >&2 || true
runuser -u hawk-webhook -- test -r "${site_dir}/index.html" &&
  echo "Service user can read the landing page outside the service namespace." >&2 ||
  echo "Service user cannot read the landing page outside the service namespace." >&2
service_pid="$(systemctl show hawk-webhook.service --property MainPID --value)"
if [[ "${service_pid}" =~ ^[1-9][0-9]*$ ]] && command -v nsenter >/dev/null 2>&1; then
  nsenter --target "${service_pid}" --mount -- \
    test -r "${site_dir}/index.html" &&
    echo "The landing page is visible inside the service mount namespace." >&2 ||
    echo "The landing page is missing inside the service mount namespace." >&2
fi
systemctl show hawk-webhook.service \
  --property DropInPaths \
  --property FragmentPath \
  --property ProtectSystem \
  --property RootDirectory >&2 || true
systemctl status hawk-webhook.service --no-pager >&2 || true
exit 1
