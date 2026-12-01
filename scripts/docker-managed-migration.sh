# 由 install.sh 装载。迁移期间由原实例锁保护旧容器、数据与运维任务。
managed_migration_legacy() {
  local operation=$1; shift
  local NEOCLOUD_MAINTENANCE_ENGINE=1 NEOCLOUD_MAINTENANCE_COMPOSE= NEOCLOUD_MAINTENANCE_CONFIG= NEOCLOUD_MAINTENANCE_STAGE=
  local -x COMPOSE_REMOVE_ORPHANS=false API_IMAGE="neocloud-api:$old_version-$arch" WEB_IMAGE="neocloud-web:$old_version-$arch"
  if [[ -n $migration_units ]]; then
    NEOCLOUD_MAINTENANCE_COMPOSE="$root/.control/maintenance/gateway.compose.yaml"
  fi
  "$operation" "$old_version" "$@"
}

managed_migration_systemctl() {
  host_privileged systemctl "$@" 8>&- 9>&-
}

managed_migration_unit_state() {
  local unit=$1 enabled active
  enabled=$(managed_migration_systemctl is-enabled "$unit") || [[ $enabled == disabled ]] || return 1
  active=$(managed_migration_systemctl is-active "$unit") || [[ $active == inactive ]] || return 1
  [[ $enabled == enabled || $enabled == disabled ]] || return 1
  [[ $active == active || $active == inactive ]] || return 1
  printf '%s/%s\n' "$enabled" "$active"
}

managed_migration_ps() {
  local format='{{.Label "com.docker.compose.service"}}'
  docker ps --filter "label=com.docker.compose.project=$project" \
    --format "${1:-$format}"
}

managed_migration_gate() {
  local state="$root/.control/maintenance/state.json" unit_project=$project
  if [[ -f $root/.control/maintenance-project ]]; then
    unit_project=$(cat -- "$root/.control/maintenance-project") || return 1
  fi
  valid_project "$unit_project" || return 1
  if [[ -e $state || -L $state ]]; then
    [[ -f $state && ! -L $state ]] || return 1
    docker run --rm --pull never --network none --interactive "$migration_web" node -e '
      const state = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
      if (state.current !== process.argv[1] || state.recoveryRequired ||
          (state.jobs ?? []).some(job => !job.finished)) process.exit(1);
    ' "$old_version" < "$state" || return 1
  fi
  if [[ -e $maintenance_config || -L $maintenance_config ]]; then
    [[ -f $maintenance_config && ! -L $maintenance_config &&
       -f $root/.control/maintenance/gateway.compose.yaml && ! -L $root/.control/maintenance/gateway.compose.yaml ]] || return 1
    command -v systemctl >/dev/null || return 1
    migration_units=$unit_project
    migration_gateway=$(managed_migration_unit_state "$migration_units-gateway.service") || return 1
    migration_worker=$(managed_migration_unit_state "$migration_units-maintenance.service") || return 1
  fi
}

managed_migration_legacy_images() {
  local directory="$root/releases/$old_version"
  (
    local version=$old_version
    validate_release_metadata "$directory"
    verify_release_images "$directory"
  ) || return 1
  [[ $(read_manifest COMMIT "$directory/manifest.txt") == "$migration_legacy_commit" ]]
}

managed_migration_legacy_preflight() {
  local directory="$root/releases/$old_version" services
  [[ -d $data_dir && ! -L $data_dir && ! -e $root/.control/candidate && ! -L $root/.control/candidate ]] ||
    fail '检查实例数据目录和未完成的安装，处理后再迁移'
  migration_legacy_commit=$(read_manifest COMMIT "$directory/manifest.txt")
  migration_web=$(sed -n 's/^WEB_IMAGE=//p' "$directory/images.env")
  managed_migration_legacy_images || fail '旧版镜像未通过身份检查'
  verify_instance_storage "$old_version"
  managed_migration_gate || fail '旧版正在维护、等待恢复或网关状态异常，请先处理当前实例'
  services=$(managed_migration_ps)
  if grep -Fxq migrate <<< "$services" || grep -Fxq managed <<< "$services"; then
    fail '已有迁移或托管服务在使用实例，请先检查现有容器'
  fi
  if grep -Fxq backend <<< "$services" || grep -Fxq web <<< "$services"; then
    [[ $(grep -Fxc backend <<< "$services") == 1 && $(grep -Fxc web <<< "$services") == 1 ]] ||
      fail '旧版服务未完整运行，请先恢复或停止两个旧容器'
    migration_serving=true
    if ! managed_migration_probe_legacy; then fail '旧服务未通过当前版本检查，请先排除故障'; fi
  fi
}

managed_migration_probe_legacy() {
  managed_migration_legacy probe || return 1
  managed_migration_legacy compose_at exec -T web node -e '
    fetch("http://backend:9090/build", {signal: AbortSignal.timeout(5000)})
      .then(async res => {
        const build = await res.json();
        if (!res.ok || build.version !== process.argv[1] || build.commit !== process.argv[2]) process.exitCode = 1;
      }).catch(() => { process.exitCode = 1 });
  ' "$old_version" "$migration_legacy_commit"
}

managed_migration_record() {
  local phase=$1 staging
  staging=$(mktemp -- "$managed_root/.migration.XXXXXXXX") || return 1
  if ! printf '%s\n' "$phase" "$old_version" "$migration_legacy_commit" "$migration_serving" \
       "$migration_units" "$migration_gateway" "$migration_worker" "$managed_image_version" > "$staging" ||
      ! sync -f "$staging" || ! mv -Tf -- "$staging" "$migration_pending"; then
    rm -f -- "$staging"
    return 1
  fi
  sync -f "$managed_root"
}

managed_migration_read() {
  local -a record=()
  local unit_project=$project unit_state='^(enabled|disabled)/(active|inactive)$'
  [[ -f $migration_pending && ! -L $migration_pending ]] || return 1
  mapfile -t record < "$migration_pending"
  [[ ${#record[@]} == 8 && ( ${record[0]} == stopping || ${record[0]} == starting ) &&
     ${record[1]} == "$old_version" && ${record[2]} =~ ^[a-f0-9]{40}$ &&
     ( ${record[3]} == true || ${record[3]} == false ) && ${record[7]} =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || return 1
  if [[ -f $root/.control/maintenance-project ]]; then
    unit_project=$(cat -- "$root/.control/maintenance-project") || return 1
  fi
  if [[ -n ${record[4]} ]]; then
    [[ ${record[4]} == "$unit_project" && ${record[5]} =~ $unit_state && ${record[6]} =~ $unit_state ]] || return 1
    valid_project "$unit_project" || return 1
  else
    [[ -z ${record[5]} && -z ${record[6]} ]] || return 1
  fi
  migration_phase=${record[0]} migration_legacy_commit=${record[2]} migration_serving=${record[3]}
  migration_units=${record[4]} migration_gateway=${record[5]} migration_worker=${record[6]} migration_wrapper=${record[7]}
}

managed_migration_stopped() {
  local attempt services active
  # Compose 停止完成后，等待 Docker 更新状态及一次性容器完成退出。
  for attempt in {1..6}; do
    if services=$(managed_migration_ps 2>/dev/null) &&
      active=$(awk '/^(backend|web|migrate|managed)$/' <<< "$services"); then
      [[ -n $active ]] || return 0
    else
      active=
    fi
    ((attempt == 6)) || sleep 1
  done
  if [[ -n $active ]]; then
    printf 'Docker 项目内仍有未停止的服务：%s\n' "${active//$'\n'/、}" >&2
    managed_migration_ps '{{.Label "com.docker.compose.service"}} {{.State}}' 2>/dev/null |
      awk '/^(backend|web|migrate|managed) (running|paused|restarting|removing|created|exited|dead)$/ { print "  " $0 }' >&2 || true
  else
    printf '复查后仍无法读取 Docker 项目的容器状态。\n' >&2
  fi
  return 1
}

managed_migration_backup() {
  local directory item
  local -a files=(data.tar.gz runtime.env)
  [[ -d $root/backups && ! -L $root/backups ]] || return 1
  migration_backup=$(mktemp -d -- "$root/backups/managed-migration-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX") || return 1
  directory=$migration_backup
  (
    umask 077
    docker run --rm --pull never --network none --user 0:0 \
      --mount "type=bind,source=$data_dir,target=/data,readonly" "$migration_web" \
      tar --numeric-owner -C /data -czf - . > "$directory/data.tar.gz"
  ) || return 1
  tar -tzf "$directory/data.tar.gz" | awk '$0 == "./app.db" { found = 1 } END { exit !found }' || return 1
  install -m 0600 -- "$root/runtime.env" "$directory/runtime.env" || return 1
  for item in current project data-dir maintenance-project; do
    if [[ -f $root/.control/$item ]]; then
      install -m 0600 -- "$root/.control/$item" "$directory/$item" || return 1
      files+=("$item")
    fi
  done
  if [[ -n $migration_units ]]; then
    install -m 0600 -- "$maintenance_config" "$directory/gateway.json" || return 1
    files+=(gateway.json)
  fi
  (
    umask 077
    cd -- "$directory" && sha256sum -- "${files[@]}" > checksums.txt &&
      sha256sum --check --status checksums.txt && sync -f .
  )
}

managed_migration_restore_unit() {
  local unit=$1 state=$2 phase=$3
  if [[ $phase == enabled ]]; then
    if [[ ${state%/*} == enabled ]]; then
      managed_migration_systemctl enable "$unit"
    else
      managed_migration_systemctl disable "$unit"
    fi
  elif [[ ${state#*/} == active ]]; then
    managed_migration_systemctl start "$unit"
  fi
}

managed_migration_recover() {
  managed_migration_read || return 1
  if [[ $migration_phase == starting ]]; then
    (managed_select_image "$migration_wrapper" && managed_compose stop managed) || return 1
  fi
  # 恢复前先确认容器停止，尤其是上次启动命令失败后仍留在运行中的容器。
  local services
  services=$(managed_migration_ps) || return 1
  if grep -Eq '^(managed|migrate)$' <<< "$services"; then return 1; fi
  if [[ $migration_serving == true ]]; then
    managed_migration_legacy_images && managed_migration_legacy migration_status &&
      managed_migration_legacy compose_at up --detach --pull never backend web && managed_migration_probe_legacy || return 1
  fi
  if [[ -n $migration_units ]]; then
    managed_migration_restore_unit "$migration_units-maintenance.service" "$migration_worker" enabled || return 1
    managed_migration_restore_unit "$migration_units-gateway.service" "$migration_gateway" enabled || return 1
    # 执行器启动会取得旧实例锁。迁移锁继续阻止第二次交接。
    flock -u 9 || return 1
    managed_migration_restore_unit "$migration_units-maintenance.service" "$migration_worker" active || return 1
    managed_migration_restore_unit "$migration_units-gateway.service" "$migration_gateway" active || return 1
    [[ $(managed_migration_unit_state "$migration_units-maintenance.service") == "$migration_worker" &&
       $(managed_migration_unit_state "$migration_units-gateway.service") == "$migration_gateway" ]] || return 1
  fi
  rm -f -- "$migration_pending" && sync -f "$managed_root"
}

managed_migration_exit() {
  local status=$1
  trap - EXIT
  if [[ $status != 0 && $migration_recover_on_error == true && -f $migration_pending && ! -f $managed_active ]]; then
    if managed_migration_recover; then
      progress '托管迁移未完成，已经恢复旧版运行状态。'
    else
      printf '托管迁移未完成且旧版恢复失败。数据和备份已保留，请排除启动故障后重试迁移命令。\n' >&2
    fi
  fi
  if [[ -n $work ]] && ! rm -rf -- "$work"; then progress "无法清理发布暂存目录：$work"; fi
  exit "$status"
}

managed_migrate() (
  local migration_pending="$managed_root/migration.pending"
  local migration_phase= migration_legacy_commit= migration_web= migration_units= migration_gateway= migration_worker= migration_wrapper=
  local migration_serving=false migration_recover_on_error=false migration_backup= work=
  [[ ! -L $managed_root && ( ! -e $managed_root || -d $managed_root ) ]] || fail '托管控制目录无效'
  mkdir -m 700 -p -- "$managed_root"
  [[ ! -L $managed_root/migration.lock ]] || fail '托管迁移锁路径无效'
  exec 8>"$managed_root/migration.lock"
  flock -n 8 || fail '另一个托管迁移正在执行'
  managed_lock
  trap 'managed_migration_exit "$?"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  if [[ -f $managed_active ]]; then
    printf '此实例已由托管 Docker 运行时管理。\n'
    return 0
  fi
  [[ $old_version == "$(current)" ]] || fail '实例版本已变化，请重试托管迁移'
  [[ $old_version =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail '托管迁移需要已安装的正式版本'
  if [[ $old_version != v0.4.3 ]] && ! is_newer_version "$old_version" v0.4.3; then
    fail '当前版本没有可用于接管的正式原生整包，请先按旧部署方式升级到 v0.4.3 或更新版本'
  fi
  work=$(release_work_dir)
  if [[ -e $migration_pending || -L $migration_pending ]]; then
    progress '恢复此前中断的托管迁移'
    managed_migration_recover || fail '无法自动恢复此前中断的托管迁移，已保留现场'
    managed_lock
    [[ $old_version == "$(current)" ]] || fail '实例版本已变化，请重试托管迁移'
    migration_units= migration_gateway= migration_worker= migration_serving=false
  fi

  managed_migration_legacy_preflight
  managed_prepare_image
  managed_prepare_instance "$old_version"
  managed_preflight "$old_version" "$migration_legacy_commit"
  managed_install_manager
  migration_recover_on_error=true
  managed_migration_record stopping || fail '无法记录托管迁移状态，旧版服务未停止'

  if [[ -n $migration_units ]]; then
    managed_migration_systemctl disable --now "$migration_units-gateway.service" "$migration_units-maintenance.service"
  fi
  managed_migration_legacy compose_at stop backend web
  managed_migration_stopped || fail '未能确认旧服务和迁移容器已停止，未创建备份'
  managed_migration_backup || fail '完整备份未通过校验，未启动托管容器'
  progress "已校验迁移前完整备份：$migration_backup"
  managed_migration_record starting || fail '无法记录备份后状态，未启动托管容器'
  managed_start "$old_version" "$migration_legacy_commit"
  if [[ $migration_serving == true ]]; then
    managed_verify_migrated_ingress "$migration_legacy_commit" || fail '原 HTTPS 入口验证未通过，未提交托管迁移'
  fi
  managed_commit
  sync -f "$managed_root"
  rm -f -- "$migration_pending"
  sync -f "$managed_root"
  printf '已将 %s 接管到托管 Docker 运行时。\n' "$old_version"
)
