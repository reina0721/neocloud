#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
source scripts/docker-managed-migration.sh

temp_base=$(realpath -- "${TMPDIR:-/tmp}")
sandbox=$(mktemp -d -- "$temp_base/neocloud-migration-test.XXXXXXXX")
trap '[[ $sandbox == "$temp_base"/neocloud-migration-test.* ]] && rm -rf -- "$sandbox"' EXIT

commit=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
old_version=v0.4.4
project=fixture
arch=amd64

fixture() {
  root="$sandbox/$1"
  data_dir="$root/data"
  managed_root="$root/.control/managed-runtime"
  managed_active="$managed_root/active"
  maintenance_config="$root/.control/maintenance/gateway.json"
  fixture_services="$root/services"
  calls="$root/calls"
  case_failure="$2"
  mkdir -p "$data_dir" "$root/releases/$old_version" "$root/backups" "$managed_root"
  printf '%s\n' "$old_version" > "$root/.control/current"
  printf '%s\n' "$project" > "$root/.control/project"
  printf 'COMMIT=%s\n' "$commit" > "$root/releases/$old_version/manifest.txt"
  printf 'WEB_IMAGE=legacy-web\n' > "$root/releases/$old_version/images.env"
  printf 'WEB_PORT=4180\n' > "$root/runtime.env"
  printf 'sqlite-fixture\n' > "$data_dir/app.db"
  printf 'backend\nweb\n' > "$fixture_services"
  : > "$calls"
}

log() { printf '%s\n' "$*" >> "$calls"; }
fail() { printf '%s\n' "$*" >&2; exit 1; }
progress() { log "$*"; }
flock() { :; }
managed_lock() { exec 9>"$root/.control/lock"; }
current() { cat -- "$root/.control/current"; }
is_newer_version() { [[ $1 == v0.4.4 && $2 == v0.4.3 ]]; }
valid_project() { [[ $1 == "$project" || $1 == fixture-gateway ]]; }
release_work_dir() { mktemp -d -- "$sandbox/work.XXXXXXXX"; }
read_manifest() { sed -n "s/^$1=//p" "$2"; }
validate_release_metadata() { [[ $version == "$old_version" ]]; }
verify_release_images() {
  log legacy-images
  [[ $case_failure != changed-image || $(grep -Fxc legacy-images "$calls") == 1 ]]
}
verify_instance_storage() { [[ -f $data_dir/app.db ]]; }
migration_status() { log legacy-schema; }
managed_migration_probe_legacy() { log legacy-probe; }
managed_prepare_image() { log managed-image; managed_image_version=v0.4.5; }
managed_select_image() { log "select:$1"; [[ $1 == v0.4.5 ]]; }
managed_prepare_instance() { log managed-config; }
managed_preflight() { log "preflight:$*"; [[ $case_failure != preflight ]]; }
managed_install_manager() { log signed-manager; }
managed_start() { log managed-start; printf 'managed\n' > "$fixture_services"; managed_verify "$@"; }
managed_verify() { log "verify:$*"; [[ $case_failure != probe && $case_failure != changed-image ]]; }
managed_verify_migrated_ingress() {
  if ! grep -q '^PUBLIC_ORIGIN=https://' "$root/runtime.env"; then return; fi
  log "ingress:$*"
  [[ $case_failure != ingress ]]
}
managed_commit() { log managed-commit; printf 'v0.4.5\n' > "$managed_active"; }
host_privileged() { "$@"; }

systemctl() {
  local operation=$1 unit state now=false
  shift
  if [[ $1 == --now ]]; then now=true; shift; fi
  for unit in "$@"; do
    case $operation in
      is-enabled)
        state=$(cat "$root/$unit.enabled"); printf '%s\n' "$state"; [[ $state == enabled ]] ;;
      is-active)
        state=$(cat "$root/$unit.active"); printf '%s\n' "$state"; [[ $state == active ]] ;;
      disable)
        log "disable:$unit"; printf 'disabled\n' > "$root/$unit.enabled"
        if [[ $now == true ]]; then printf 'inactive\n' > "$root/$unit.active"; fi ;;
      enable) log "enable:$unit"; printf 'enabled\n' > "$root/$unit.enabled" ;;
      start) log "start:$unit"; printf 'active\n' > "$root/$unit.active" ;;
      *) return 1 ;;
    esac
  done
}

compose_at() {
  [[ $API_IMAGE == "neocloud-api:$old_version-$arch" && $WEB_IMAGE == "neocloud-web:$old_version-$arch" ]] || return 1
  [[ $COMPOSE_REMOVE_ORPHANS == false ]] || return 1
  if [[ -f $maintenance_config ]]; then
    [[ $NEOCLOUD_MAINTENANCE_COMPOSE == "$root/.control/maintenance/gateway.compose.yaml" ]] || return 1
  fi
  case $2 in
    stop) log legacy-stop; : > "$fixture_services" ;;
    up) log legacy-start; printf 'backend\nweb\n' > "$fixture_services" ;;
    *) return 1 ;;
  esac
}

managed_compose() {
  [[ $* == 'stop managed' ]] || return 1
  log managed-stop
  [[ $case_failure != stop ]] || return 1
  : > "$fixture_services"
}

docker() {
  case $1 in
    ps)
      [[ $# == 5 && $2 == --filter && $3 == "label=com.docker.compose.project=$project" &&
         $4 == --format && $5 == '{{.Label "com.docker.compose.service"}}' ]] || return 1
      cat -- "$fixture_services" ;;
    run)
      log full-archive
      [[ $case_failure != backup ]] || return 1
      tar -C "$data_dir" -czf - .
      ;;
    *) return 1 ;;
  esac
}

run_migration() {
  local want_status=$1 status
  set +e
  (set -e; managed_migrate) > "$root/output" 2>&1
  status=$?
  set -e
  if [[ $status != "$want_status" ]]; then cat "$root/output"; return 1; fi
}

fixture success none
export API_IMAGE=ambient-api WEB_IMAGE=ambient-web COMPOSE_REMOVE_ORPHANS=true
run_migration 0
[[ -f $managed_active && ! -e $managed_root/migration.pending && $(cat "$fixture_services") == managed ]]
[[ $(cat "$root/runtime.env") == WEB_PORT=4180 ]]
[[ $(cat "$data_dir/app.db") == sqlite-fixture ]]
awk '/signed-manager/ { manager = NR } /legacy-stop/ { stop = NR } /full-archive/ { archive = NR } \
     /managed-start/ { start = NR } /managed-commit/ { commit = NR } \
     END { exit !(manager && stop > manager && archive > stop && start > archive && commit > start) }' "$calls"

fixture prepare preflight
run_migration 1
[[ ! -e $managed_active && ! -e $managed_root/migration.pending ]]
! grep -Fxq legacy-stop "$calls"

fixture snapshot backup
run_migration 1
[[ ! -e $managed_active && ! -e $managed_root/migration.pending ]]
grep -Fxq legacy-start "$calls"
! grep -Fxq managed-start "$calls"

fixture probe probe
run_migration 1
[[ ! -e $managed_active && ! -e $managed_root/migration.pending ]]
awk '/managed-stop/ { stopped = NR } /legacy-start/ { started = NR } END { exit !(stopped && started > stopped) }' "$calls"

fixture image changed-image
run_migration 1
[[ ! -e $managed_active && -e $managed_root/migration.pending && ! -s $fixture_services ]]
grep -Fxq managed-stop "$calls"
! grep -Fxq legacy-start "$calls"

fixture ingress ingress
printf 'PUBLIC_ORIGIN=https://fixture.test\n' >> "$root/runtime.env"
run_migration 1
[[ ! -e $managed_active && ! -e $managed_root/migration.pending ]]
grep -Fxq "ingress:$commit" "$calls"
grep -Fxq legacy-start "$calls"

fixture stopped ingress
printf 'PUBLIC_ORIGIN=https://fixture.test\n' >> "$root/runtime.env"
: > "$fixture_services"
run_migration 0
[[ -f $managed_active ]]
! grep -q '^ingress:' "$calls"

fixture gateway probe
mkdir -p "$root/.control/maintenance"
printf 'fixture-gateway\n' > "$root/.control/maintenance-project"
printf '{}\n' > "$maintenance_config"
printf 'services: {}\n' > "$root/.control/maintenance/gateway.compose.yaml"
gateway_unit=fixture-gateway-gateway.service
worker_unit=fixture-gateway-maintenance.service
printf 'enabled\n' > "$root/$gateway_unit.enabled"
printf 'disabled\n' > "$root/$worker_unit.enabled"
printf 'active\n' > "$root/$gateway_unit.active"
printf 'active\n' > "$root/$worker_unit.active"
run_migration 1
[[ ! -e $managed_active && ! -e $managed_root/migration.pending ]]
[[ $(cat "$root/$gateway_unit.enabled") == enabled && $(cat "$root/$worker_unit.enabled") == disabled ]]
[[ $(cat "$root/$gateway_unit.active") == active && $(cat "$root/$worker_unit.active") == active ]]
awk '/disable:.*gateway.service/ { disable = NR } /legacy-stop/ { stop = NR } \
     /legacy-start/ { restore = NR } /start:.*gateway.service/ { start = NR } \
     END { exit !(disable && stop > disable && restore > stop && start > restore) }' "$calls"

fixture interrupted stop
printf '%s\n%s\n%s\ntrue\n\n\n\nv0.4.5\n' starting "$old_version" "$commit" > "$managed_root/migration.pending"
printf 'managed\n' > "$fixture_services"
run_migration 1
[[ -f $managed_root/migration.pending && $(cat "$fixture_services") == managed ]]
grep -Fxq select:v0.4.5 "$calls"
! grep -Fxq legacy-start "$calls"
case_failure=none
run_migration 0
[[ -f $managed_active && ! -e $managed_root/migration.pending && $(cat "$fixture_services") == managed ]]

printf '托管迁移事务检查通过。\n'
