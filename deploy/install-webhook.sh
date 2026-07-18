#!/usr/bin/env bash

set -euo pipefail
umask 077

app_dir="/opt/cybrense-hawk"
config_dir="/etc/cybrense-hawk"
journal_key="${config_dir}/journal.key"
state_dir="/var/lib/cybrense-hawk"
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

if [[ -f "${temporary_directory}/decommission-hawk-webhook" ]]; then
  echo "Decommissioning the retired Hawk webhook service."
  systemctl stop hawk-webhook.service >/dev/null 2>&1 || true
  systemctl disable hawk-webhook.service >/dev/null 2>&1 || true

  if [[ -f "${site_file}" ]]; then
    site_backup="${temporary_directory}/mail.cybrense.com.previous"
    cp "${site_file}" "${site_backup}"
    awk -v include_line="${include_line}" '
      $0 != include_line { print }
    ' "${site_file}" > "${temporary_directory}/mail.cybrense.com.updated"
    install -o root -g root -m 0644 \
      "${temporary_directory}/mail.cybrense.com.updated" \
      "${site_file}"
  fi
  if [[ -f "${snippet_file}" ]]; then
    snippet_backup="${temporary_directory}/nginx-hawk-webhook.previous"
    cp "${snippet_file}" "${snippet_backup}"
    rm -f "${snippet_file}"
  fi

  if ! nginx -t; then
    if [[ -n "${site_backup}" ]]; then
      cp "${site_backup}" "${site_file}"
    fi
    if [[ -n "${snippet_backup}" ]]; then
      cp "${snippet_backup}" "${snippet_file}"
    fi
    echo "Nginx validation failed; webhook configuration was restored." >&2
    exit 1
  fi

  rm -f "${service_file}"
  rm -rf "${app_dir}" "${config_dir}" "${state_dir}"
  systemctl daemon-reload
  nginx -s reload
  userdel hawk-webhook >/dev/null 2>&1 || true
  rm -f "${forced_installer}"
  echo "Hawk webhook service and public routes were removed."
  exit 0
fi

for required_file in \
  "scripts/webhook.mjs" \
  "scripts/dependency-intelligence.mjs" \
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
bootstrap_journal_key="$(
  sed -n 's/^HAWK_JOURNAL_KEY=//p' \
    "${temporary_directory}/secrets/webhook.env" |
    tail -n 1
)"
if [[ ! "${bootstrap_journal_key}" =~ ^[A-Fa-f0-9]{64}$ ]]; then
  echo "The durable journal key is missing or invalid." >&2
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

if [[ -L "${state_dir}" ]]; then
  systemctl stop hawk-webhook.service >/dev/null 2>&1 || true
  unlink "${state_dir}"
fi

install -d -o root -g root -m 0755 "${app_dir}"
install -d -o root -g root -m 0755 "${app_dir}/scripts"
install -d -o root -g root -m 0755 "${config_dir}"
install -d -o hawk-webhook -g hawk-webhook -m 0700 "${state_dir}"
if [[ ! -s "${journal_key}" ]]; then
  printf '%s\n' "${bootstrap_journal_key}" \
    > "${temporary_directory}/journal.key"
  install -o hawk-webhook -g hawk-webhook -m 0400 \
    "${temporary_directory}/journal.key" \
    "${journal_key}"
fi
chown hawk-webhook:hawk-webhook "${journal_key}"
chmod 0400 "${journal_key}"

# Remove only the known files from the retired public dashboard deployment.
for legacy_file in \
  "${app_dir}/site/index.html" \
  "${app_dir}/site/dashboard.html" \
  "${app_dir}/site/privacy.html" \
  "${app_dir}/site/support.html" \
  "${app_dir}/site/styles.css" \
  "${app_dir}/site/app.js" \
  "${app_dir}/site/assets/hawk.png" \
  "${app_dir}/site/assets/hero.png" \
  "/var/lib/cybrense-hawk/dashboard-history.json"
do
  rm -f "${legacy_file}"
done
rmdir "${app_dir}/site/assets" "${app_dir}/site" 2>/dev/null || true

install -o root -g root -m 0644 \
  "${temporary_directory}/scripts/webhook.mjs" \
  "${app_dir}/scripts/webhook.mjs"
install -o root -g root -m 0644 \
  "${temporary_directory}/scripts/dependency-intelligence.mjs" \
  "${app_dir}/scripts/dependency-intelligence.mjs"
install -o hawk-webhook -g hawk-webhook -m 0400 \
  "${temporary_directory}/secrets/private-key.pem" \
  "${config_dir}/private-key.pem"
grep -v '^HAWK_JOURNAL_KEY=' \
  "${temporary_directory}/secrets/webhook.env" \
  > "${temporary_directory}/webhook.env"
install -o root -g root -m 0600 \
  "${temporary_directory}/webhook.env" \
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
    http://127.0.0.1:8790/health >/dev/null; then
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
systemctl status hawk-webhook.service --no-pager >&2 || true
exit 1
