#!/usr/bin/env bash
set -Eeuo pipefail

api_version="${GITHUB_API_VERSION:-2026-03-10}"
repository="${HAWK_RUNNER_REPOSITORY:-MrBoodj011/HawkOps}"
runner_template="${HAWK_RUNNER_TEMPLATE:-/opt/actions-runner}"
runner_state="${HAWK_RUNNER_STATE:-/var/lib/hawkops-runner}"
runner_group_id="${HAWK_RUNNER_GROUP_ID:-1}"
runner_labels="${HAWK_RUNNER_LABELS:-self-hosted,linux,x64,hawkops}"
runner_name_prefix="${HAWK_RUNNER_NAME_PREFIX:-hawkops-jit}"
runner_job_user="${HAWK_RUNNER_JOB_USER:-hawkops-runner}"
work_folder="${HAWK_RUNNER_WORK_FOLDER:-_work}"
poll_delay="${HAWK_RUNNER_POLL_SECONDS:-2}"
maximum_backoff="${HAWK_RUNNER_MAX_BACKOFF_SECONDS:-60}"

die() {
  printf 'HawkOps runner controller: %s\n' "$*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || die "required command is missing: $1"
}

cleanup() {
  if [[ -n "${job_directory:-}" && -d "${job_directory}" ]]; then
    find "${job_directory}" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
    rmdir "${job_directory}" 2>/dev/null || true
  fi
}

trap cleanup EXIT INT TERM

[[ "$(id -u)" -eq 0 ]] ||
  die "the controller must run as root so the workflow can use a separate unprivileged identity"
[[ "${repository}" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] ||
  die "HAWK_RUNNER_REPOSITORY must use owner/repository format"
[[ "${runner_group_id}" =~ ^[1-9][0-9]*$ ]] ||
  die "HAWK_RUNNER_GROUP_ID must be a positive integer"
[[ "${poll_delay}" =~ ^[1-9][0-9]*$ ]] ||
  die "HAWK_RUNNER_POLL_SECONDS must be a positive integer"
[[ "${maximum_backoff}" =~ ^[1-9][0-9]*$ ]] ||
  die "HAWK_RUNNER_MAX_BACKOFF_SECONDS must be a positive integer"
[[ "${work_folder}" =~ ^[A-Za-z0-9._-]+$ ]] ||
  die "HAWK_RUNNER_WORK_FOLDER must be a safe relative directory name"
[[ "${runner_job_user}" =~ ^[a-z_][a-z0-9_-]*[$]?$ ]] ||
  die "HAWK_RUNNER_JOB_USER must be a safe local account name"

require_command curl
require_command jq
require_command mktemp
require_command uname
require_command cp
require_command realpath
require_command setpriv

[[ -d "${runner_template}" ]] ||
  die "HAWK_RUNNER_TEMPLATE must be an existing directory"
[[ -d "${runner_state}" ]] ||
  die "HAWK_RUNNER_STATE must be an existing directory"
id "${runner_job_user}" >/dev/null 2>&1 ||
  die "HAWK_RUNNER_JOB_USER does not exist: ${runner_job_user}"
runner_job_uid="$(id -u "${runner_job_user}")"
runner_job_gid="$(id -g "${runner_job_user}")"
[[ "${runner_job_uid}" -ne 0 ]] ||
  die "HAWK_RUNNER_JOB_USER must be an unprivileged account"

runner_template="$(realpath "${runner_template}")"
runner_state="$(realpath "${runner_state}")"
[[ -x "${runner_template}/run.sh" ]] ||
  die "GitHub Actions runner is not installed at ${runner_template}"
[[ -d "${runner_state}" && -w "${runner_state}" ]] ||
  die "HAWK_RUNNER_STATE must be an existing writable directory"
[[ -n "${HAWK_RUNNER_ADMIN_TOKEN:-}" ]] ||
  die "HAWK_RUNNER_ADMIN_TOKEN is required"
admin_token="${HAWK_RUNNER_ADMIN_TOKEN}"
unset HAWK_RUNNER_ADMIN_TOKEN

IFS=',' read -r -a labels <<<"${runner_labels}"
labels_json="$(
  printf '%s\n' "${labels[@]}" |
    jq -Rsc 'split("\n") | map(select(length > 0))'
)"
[[ "$(jq 'length' <<<"${labels_json}")" -ge 1 ]] ||
  die "at least one runner label is required"

backoff="${poll_delay}"
while true; do
  runner_name="${runner_name_prefix}-$(hostname)-$(date +%s)-${RANDOM}"
  payload="$(
    jq -n \
      --arg name "${runner_name}" \
      --arg work_folder "${work_folder}" \
      --argjson labels "${labels_json}" \
      --argjson runner_group_id "${runner_group_id}" \
      '{
        labels: $labels,
        name: $name,
        runner_group_id: $runner_group_id,
        work_folder: $work_folder
      }'
  )"
  response_file="$(mktemp)"
  status="$(
    printf 'header = "Authorization: Bearer %s"\n' "${admin_token}" |
    curl --config - \
      --silent --show-error \
      --output "${response_file}" \
      --write-out '%{http_code}' \
      --request POST \
      --header 'Accept: application/vnd.github+json' \
      --header "X-GitHub-Api-Version: ${api_version}" \
      --header 'Content-Type: application/json' \
      "https://api.github.com/repos/${repository}/actions/runners/generate-jitconfig" \
      --data "${payload}" || printf '000'
  )"

  if [[ "${status}" != "201" ]]; then
    message="$(jq -r '.message // "unknown GitHub API error"' "${response_file}" 2>/dev/null || true)"
    rm -f -- "${response_file}"
    printf 'HawkOps runner controller: JIT registration failed (%s): %s; retrying in %ss\n' \
      "${status}" "${message}" "${backoff}" >&2
    sleep "${backoff}"
    backoff=$((backoff * 2))
    ((backoff > maximum_backoff)) && backoff="${maximum_backoff}"
    continue
  fi

  encoded_jit_config="$(jq -er '.encoded_jit_config' "${response_file}")"
  rm -f -- "${response_file}"
  backoff="${poll_delay}"
  job_directory="$(mktemp -d "${runner_state}/hawkops-job.XXXXXXXX")"
  chmod 700 "${job_directory}"
  cp --archive --reflink=auto "${runner_template}/." "${job_directory}/"
  chown -R "${runner_job_uid}:${runner_job_gid}" "${job_directory}"

  printf 'HawkOps runner controller: starting ephemeral runner %s\n' "${runner_name}"
  (
    cd "${job_directory}"
    setpriv \
      --reuid="${runner_job_uid}" \
      --regid="${runner_job_gid}" \
      --init-groups \
      --no-new-privs \
      env -i \
      HOME="${job_directory}" \
      LANG="${LANG:-C.UTF-8}" \
      PATH="${PATH}" \
      RUNNER_ALLOW_RUNASROOT=0 \
      "./run.sh" --jitconfig "${encoded_jit_config}"
  )
  cleanup
  job_directory=""
  sleep "${poll_delay}"
done
