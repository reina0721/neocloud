# 由 install.sh 装配。应用版本由容器内的 neocloud-host 管理。

managed_lock() {
  mkdir -p -- "$root/.control"
  exec 9>"$root/.control/lock"
  flock -n 9 || fail '另一个实例管理操作正在执行'
}

# 只在初装记录已经提交后发布一份完整的已验签归档。
managed_save_install_archive() {
  local source=$1 cache=$2 staged="$2.new"
  [[ -f $managed_root/install.pending && ! -L $managed_root/install.pending ]] || return 1
  [[ $source != "$cache" ]] || return 0
  if [[ -L $cache || -L $staged || ( -e $cache && ! -f $cache ) || ( -e $staged && ! -f $staged ) ]]; then
    progress '托管镜像安装缓存路径无效，本次仍使用已校验的归档'
    return 1
  fi
  if ! rm -f -- "$staged" || ! { ln -- "$source" "$staged" 2>/dev/null || cp --reflink=auto -- "$source" "$staged"; } ||
     ! mv -T -- "$staged" "$cache"; then
    rm -f -- "$staged" || true
    progress '无法保留托管镜像安装缓存，本次仍使用已校验的归档'
    return 1
  fi
  return 0
}

managed_clear_install_archive() {
  local path
  for path in "$1" "$1.new"; do
    if [[ -f $path && ! -L $path ]] && ! rm -- "$path"; then
      progress "无法清理托管镜像安装缓存：$path"
    fi
  done
}

managed_prepare_image() {
  local fresh_phase=${1:-} resume=false
  resolve_version
  [[ $version =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail '托管容器需要正式版本'
  managed_image_version=$version
  managed_image_dir="$managed_root/images/$managed_image_version"
  local archive="neocloud_${version}_linux_${arch}_docker-managed.tar.gz" member manifest ref listing
  local archive_path expected actual inspect_manifest
  if [[ -n $work ]]; then rm -rf -- "$work"; fi
  work=$(release_work_dir)
  fetch_asset checksums.txt "$work/checksums.txt"
  verify_release_signature
  archive_path="$work/$archive"
  if [[ -n $fresh_phase ]]; then managed_install_cache="$managed_root/install-$archive"; fi
  if [[ -n $fresh_phase && $offline == false && -z $release_source ]]; then
    if [[ $fresh_phase == first ]]; then managed_install_archive=$archive_path; fi
    if [[ $fresh_phase == resume && -f $managed_root/install.pending && ! -L $managed_root/install.pending ]]; then
      resume=true
      if [[ -e $managed_install_cache || -L $managed_install_cache ]]; then
        expected=$(asset_digest "$archive")
        if [[ -f $managed_install_cache && ! -L $managed_install_cache ]] &&
           actual=$(sha256sum < "$managed_install_cache") && [[ ${actual%% *} == "$expected" ]]; then
          archive_path=$managed_install_cache
          progress "复用已校验的托管镜像归档 $archive"
        else
          progress "托管镜像缓存校验失败，重新下载 $archive"
        fi
      fi
    fi
  fi
  if [[ $archive_path == "$work/$archive" ]]; then
    fetch_asset "$archive" "$archive_path"
    verify_asset_file "$archive" "$archive_path"
  fi
  fetch_asset install.sh "$work/install.sh"
  verify_asset_file install.sh "$work/install.sh"
  listing=$(tar -tzf "$archive_path" | LC_ALL=C sort)
  [[ $listing == $'compose.yaml\nimages.env\nimages.tar\nmanifest.txt' ]] || fail '托管镜像包文件列表不符合规范'
  tar -tvzf "$archive_path" | awk 'substr($1,1,1) != "-" {exit 1}' || fail '托管镜像包只能包含普通文件'
  mkdir -- "$work/image"
  local -a members=()
  if [[ $resume == true ]]; then members=(compose.yaml images.env manifest.txt); fi
  tar -xzf "$archive_path" --directory "$work/image" --no-same-owner --no-same-permissions "${members[@]}" || fail '解包托管镜像失败'
  manifest="$work/image/manifest.txt"
  ref="neocloud-managed:$version-$arch"
  [[ $(read_manifest FORMAT "$manifest") == 1 && $(read_manifest VERSION "$manifest") == "$version" &&
     $(read_manifest ARCH "$manifest") == "$arch" && $(read_manifest MANAGED_IMAGE "$manifest") == "$ref" ]] || fail '托管镜像清单与目标不匹配'
  cmp -s -- "$work/image/images.env" <(printf 'MANAGED_IMAGE=%s\n' "$ref") || fail '托管镜像引用无效'
  inspect_manifest=$manifest
  if [[ $resume == true && ( -L $managed_root/images || -L $managed_image_dir ) ]]; then fail '托管镜像元数据目录不能是符号链接'; fi
  if [[ -d $managed_image_dir ]]; then
    for member in compose.yaml images.env manifest.txt; do
      if [[ $resume == true && ( ! -f $managed_image_dir/$member || -L $managed_image_dir/$member ) ]]; then
        fail '已保存的托管镜像元数据须为普通文件'
      fi
      cmp -s -- "$managed_image_dir/$member" "$work/image/$member" || fail '同版本托管镜像元数据发生变化'
    done
    if [[ $resume == true ]]; then
      for member in daemon-id daemon-id.new; do
        if [[ -L $managed_image_dir/$member || ( -e $managed_image_dir/$member && ! -f $managed_image_dir/$member ) ]]; then
          fail '已保存的 Docker 镜像身份记录须为普通文件'
        fi
      done
      inspect_manifest="$managed_image_dir/manifest.txt"
    fi
  fi
  if [[ $resume == true ]]; then
    if managed_save_install_archive "$archive_path" "$managed_install_cache"; then archive_path=$managed_install_cache; fi
    if managed_daemon_id=$(managed_image_id "$inspect_manifest" false 2>/dev/null); then
      progress "本地托管镜像已通过身份核对，复用 $ref"
      return
    fi
    tar -xzf "$archive_path" --directory "$work/image" --no-same-owner --no-same-permissions images.tar || fail '解包托管镜像失败'
  fi
  progress "导入已验签的托管镜像 $ref"
  docker image load --input "$work/image/images.tar" || fail '托管镜像导入失败'
  managed_daemon_id=$(managed_image_id "$manifest") || fail '托管镜像身份校验失败'
  if [[ ${managed_defer_image_store:-false} == false ]]; then managed_store_image; fi
}

managed_store_image() {
  mkdir -p -- "$managed_root/images"
  if [[ ! -d $managed_image_dir ]]; then
    local staging
    staging=$(mktemp -d "$managed_root/images/.candidate.XXXXXXXX")
    cp -- "$work/image/compose.yaml" "$work/image/images.env" "$work/image/manifest.txt" "$staging/"
    printf '%s\n' "$managed_daemon_id" > "$staging/daemon-id"
    mv -T -- "$staging" "$managed_image_dir"
  else
    printf '%s\n' "$managed_daemon_id" > "$managed_image_dir/daemon-id.new"
    mv -T -- "$managed_image_dir/daemon-id.new" "$managed_image_dir/daemon-id"
  fi
}

managed_image_id() {
  local manifest=$1 allow_export=${2:-true} ref expected actual commit tag
  tag=$(read_manifest VERSION "$manifest")
  ref="neocloud-managed:$tag-$arch"
  commit=$(read_manifest COMMIT "$manifest")
  expected=$(read_manifest MANAGED_ID "$manifest")
  [[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && $commit =~ ^[a-f0-9]{40}$ && $expected =~ ^sha256:[a-f0-9]{64}$ ]] || return 1
  actual=$(docker image inspect --format '{{.Id}}|{{.Os}}|{{.Architecture}}|{{index .Config.Labels "org.opencontainers.image.version"}}|{{index .Config.Labels "org.opencontainers.image.revision"}}' "$ref") || return 1
  [[ ${actual#*|} == "linux|$arch|$tag|$commit" && ${actual%%|*} =~ ^sha256:[a-f0-9]{64}$ ]] || return 1
  if [[ ${actual%%|*} != "$expected" ]]; then
    # containerd 返回 manifest 身份。首次导入校验原始配置，并保留已核对的 daemon 身份。
    if [[ $manifest == "$work/image/manifest.txt" && -n $work ]]; then
      [[ $allow_export == true ]] || return 1
      verify_config_identity "$ref" "$expected" MANAGED
    else
      [[ -f ${manifest%/*}/daemon-id && $(cat -- "${manifest%/*}/daemon-id") == "${actual%%|*}" ]] || return 1
    fi
  fi
  printf '%s\n' "${actual%%|*}"
}

managed_select_image() {
  managed_image_version=$1
  [[ $managed_image_version =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail '托管镜像版本记录无效'
  managed_image_dir="$managed_root/images/$managed_image_version"
  [[ -f $managed_image_dir/compose.yaml ]] || fail '缺少托管镜像部署文件'
}

managed_install_manager() {
  [[ -n $work && -f $work/install.sh ]] || fail '缺少已验签的实例管理器'
  install -m 0755 -- "$work/install.sh" "$root/.control/managed-runtime/install.new"
  mv -T -- "$root/.control/managed-runtime/install.new" "$root/install.sh"
}

managed_volume() {
  local action=$1 directory=$2 owner=${3:-}
  local mount="type=bind,source=$directory,target=/run/neocloud-volume"
  local -a args=()
  [[ -d $directory && ! -L $directory ]] || return 1
  if [[ $action == validate ]]; then mount+=,readonly; fi
  if [[ -n $owner ]]; then args=(--container-volume-owner "$owner"); fi
  docker run --rm --pull never --network none --user 0:0 \
    --mount "$mount" \
    "neocloud-managed:$managed_image_version-$arch" --container-volume "$action" "${args[@]}" 9>&-
}

managed_prepare_instance() {
  local initial=$1 container proxy=$trusted_proxy configured_bind configured_origin template
  [[ -d $managed_root/native-state ]] || mkdir -m 0700 -- "$managed_root/native-state"
  managed_volume initialize "$managed_root/native-state" || fail '无法准备托管状态目录权限'
  if [[ ! -f $managed_root/config.yaml ]]; then
    template="neocloud-managed:$managed_image_version-$arch"
    if [[ $command_name == migrate-managed ]]; then template="neocloud-api:$initial-$arch"; fi
    container=$(docker container create --pull never "$template") || fail '无法读取实例初始配置'
    if ! docker container cp "$container:/app/config.yaml" "$work/config.yaml"; then
      docker container rm "$container" >/dev/null || true
      fail '托管镜像缺少初始配置'
    fi
    docker container rm "$container" >/dev/null
    install -m 0644 -- "$work/config.yaml" "$managed_root/config.yaml.new"
    mv -T -- "$managed_root/config.yaml.new" "$managed_root/config.yaml"
  fi
  configured_bind=$(sed -n 's/^WEB_BIND=//p' "$root/runtime.env")
  configured_origin=$(sed -n 's/^PUBLIC_ORIGIN=//p' "$root/runtime.env")
  if [[ -z $proxy && $configured_origin == https://* && $configured_bind == 127.0.0.1 ]]; then
    proxy=$(docker network inspect --format '{{range .IPAM.Config}}{{if .Gateway}}{{println .Gateway}}{{end}}{{end}}' "${project}_default" 2>/dev/null | awk '/^[0-9]+\./ && !seen++ {print}' || true)
  fi
  if [[ $configured_origin == https://* && -z $proxy ]]; then
    fail 'HTTPS 入口需要 --trusted-proxy 指定容器实际看到的直连代理 IP'
  fi
  if [[ -n $proxy ]]; then
    local bits=32
    [[ $proxy =~ ^([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+|[0-9a-fA-F:]*:[0-9a-fA-F:.]+)$ && $proxy != 0.0.0.0 && $proxy != :: ]] || fail '可信代理需要单个有效 IP'
    [[ $proxy != *:* ]] || bits=128
    printf "NEOCLOUD_MANAGED_TRUSTED_PROXY_CIDRS='[\"%s/%s\"]'\n" "$proxy" "$bits" > "$managed_root/ingress.env.new"
  else
    printf 'NEOCLOUD_MANAGED_TRUSTED_PROXY_CIDRS=[]\n' > "$managed_root/ingress.env.new"
  fi
  mv -T -- "$managed_root/ingress.env.new" "$managed_root/ingress.env"
  printf '%s\n' "$initial" > "$managed_root/initial.new"
  mv -T -- "$managed_root/initial.new" "$managed_root/initial"
}

managed_compose() (
  unset WEB_BIND WEB_PORT PUBLIC_ORIGIN ALLOWED_ORIGINS SITE_ORIGINS SETUP_TOKEN ALLOW_INSECURE_HTTP NEOCLOUD_MANAGED_TRUSTED_PROXY_CIDRS
  export MANAGED_IMAGE="neocloud-managed:$managed_image_version-$arch"
  local NEOCLOUD_MANAGED_DATA_DIR=$data_dir NEOCLOUD_MANAGED_STATE_DIR="$managed_root/native-state"
  local NEOCLOUD_MANAGED_CONFIG_PATH="$managed_root/config.yaml" NEOCLOUD_MANAGED_INITIAL_VERSION
  NEOCLOUD_MANAGED_INITIAL_VERSION=$(cat -- "$managed_root/initial") || return 1
  export NEOCLOUD_MANAGED_DATA_DIR NEOCLOUD_MANAGED_STATE_DIR NEOCLOUD_MANAGED_CONFIG_PATH NEOCLOUD_MANAGED_INITIAL_VERSION
  COMPOSE_REMOVE_ORPHANS=false COMPOSE_IGNORE_ORPHANS=true docker compose --project-directory "$root" --project-name "$project" --env-file "$root/runtime.env" \
    --env-file "$managed_image_dir/images.env" --env-file "$managed_root/ingress.env" --file "$managed_image_dir/compose.yaml" "$@" 9>&-
)

managed_bootstrap() {
  local operation=$1 version=$2 release_source= offline=false file
  local -a mounts=() flags=()
  if [[ -n $initial_release_source ]]; then
    release_source=$initial_release_source
  elif [[ $version == "$managed_image_version" ]]; then
    release_source=$managed_wrapper_source
  fi
  if [[ -n $release_source ]]; then
    [[ -n $trust_dir && $trust_dir != "$release_source" && $trust_dir != "$release_source/"* && -f $trust_dir/trusted_root.json ]] || fail '离线引导缺少独立信任根'
    mkdir -m 0755 -- "$work/seed" "$work/trust"
    for file in "neocloud_${version}_linux_${arch}_managed-full.zip" checksums.txt checksums.txt.sigstore.json; do
      fetch_asset "$file" "$work/seed/$file"
      chmod 0444 -- "$work/seed/$file"
    done
    install -m 0444 -- "$trust_dir/trusted_root.json" "$work/trust/trusted_root.json"
    mounts=(-v "$work/seed:/run/neocloud-release:ro" -v "$work/trust:/run/neocloud-trust:ro")
    flags=(--release-dir /run/neocloud-release --trust-dir /run/neocloud-trust)
  elif [[ $managed_require_offline == true ]]; then
    fail '离线接管必须提供当前应用版本的 --initial-release-dir'
  fi
  managed_compose run --rm --no-deps "${mounts[@]}" managed "$operation" --root /app --initial "$version" "${flags[@]}"
}

managed_preflight() {
  local result
  result=$(managed_bootstrap --prepare-full "$1") || fail '托管整包预检失败'
  [[ $result == *\"version\":\""$1"\"* && $result == *\"commit\":\""$2"\"* ]] || fail '签名整包版本或提交与现有实例不一致'
}

managed_verify() {
  local expected=${1:-} commit=${2:-} result deadline=$((SECONDS + wait_timeout))
  while ((SECONDS < deadline)); do
    if result=$(managed_compose exec -T managed /app/neocloud-host --build-info 2>/dev/null) &&
      [[ -n $result && ( -z $expected || $result == *\"version\":\""$expected"\"* ) &&
         ( -z $commit || $result == *\"commit\":\""$commit"\"* ) ]]; then return 0; fi
    sleep 2
  done
  return 1
}

managed_verify_migrated_ingress() {
  local commit=$1 origin result status csrf
  local cookie_jar="$work/ingress-cookies"
  local csrf_response='^\{[[:space:]]*"token"[[:space:]]*:[[:space:]]*"([0-9a-f]{64})"[[:space:]]*\}$'
  local -a request=(curl --silent --show-error --noproxy '*' --proto '=https' --max-time 15)
  origin=$(sed -n 's/^PUBLIC_ORIGIN=//p' "$root/runtime.env")
  [[ $origin == https://* ]] || return 0
  result=$("${request[@]}" --fail "$origin/api/host/v1/web-build") || return 1
  [[ $result == *\"buildId\":\""$commit"\"* ]] || { printf 'HTTPS 入口的 Web 构建与原实例不一致。\n' >&2; return 1; }
  # 先取得匿名 CSRF 凭据，验证同源写请求能通过 CSRF 并到达会话鉴权。
  result=$("${request[@]}" --fail --cookie-jar "$cookie_jar" --header "Origin: $origin" \
    "$origin/api/console/v1/auth/csrf") || return 1
  [[ $result =~ $csrf_response && -s $cookie_jar ]] || { printf 'HTTPS 入口未返回有效的匿名 CSRF 凭据。\n' >&2; return 1; }
  csrf=${BASH_REMATCH[1]}
  status=$("${request[@]}" --cookie "$cookie_jar" --output /dev/null --write-out '%{http_code}' \
    --header "Origin: $origin" --header "X-CSRF-Token: $csrf" --header 'Content-Type: application/json' \
    --data '{}' "$origin/api/console/v1/deployment/native-update/jobs") || return 1
  [[ $status == 401 ]] || { printf 'HTTPS 更新入口的匿名请求返回 HTTP %s，预期为 401。\n' "$status" >&2; return 1; }
}

managed_verify_data() {
  managed_volume validate "$data_dir" "$layout_owner"
}

managed_start() {
  managed_image_id "$managed_image_dir/manifest.txt" >/dev/null || return 1
  managed_verify_data || { printf '原数据目录缺失或实例归属不匹配\n' >&2; return 1; }
  if [[ -f $managed_active ]]; then
    host_privileged test -f "$managed_root/native-state/state.db" || { printf '持久升级状态缺失，请从实例备份恢复\n' >&2; return 1; }
  fi
  managed_compose up --detach --no-build --pull never managed || return 1
  managed_verify "${1:-}" "${2:-}"
}

managed_commit() {
  local install_archive=${1:-}
  managed_install_manager
  printf '%s\n' "$managed_image_version" > "$managed_active.new"
  if [[ -n $install_archive ]]; then managed_clear_install_archive "$install_archive"; fi
  mv -T -- "$managed_active.new" "$managed_active"
  rm -f -- "$managed_root/install.pending"
}

managed_update_runtime() {
  local original=$managed_image_version selected=$version
  managed_lock
  managed_prepare_image
  if [[ $managed_image_version == "$original" ]]; then
    printf '托管镜像 %s 已通过校验。\n' "$original"
    return 0
  fi
  if ! managed_start; then
    # 候选和旧容器属于同一个 Compose 服务。先停止候选，保留原选择记录。
    if managed_compose stop managed; then
      managed_select_image "$original"
      if managed_start; then fail "托管镜像 $selected 启动失败，已恢复 $original"; fi
    fi
    fail "托管镜像 $selected 启动失败；原选择 $original 已保留，请检查日志"
  fi
  managed_commit
  printf '托管镜像已切换：%s → %s。\n' "$original" "$managed_image_version"
}

managed_backup() {
  local directory running status=0 item
  local -a files=(runtime.env config.yaml ingress.env initial active data.tar.gz native-state.tar.gz)
  managed_lock
  running=$(managed_compose ps --status running --quiet managed)
  [[ -d $root/backups && ! -L $root/backups ]] || fail '备份目录无效'
  directory=$(mktemp -d "$root/backups/managed-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX")
  managed_image_id "$managed_image_dir/manifest.txt" >/dev/null || fail '托管镜像身份校验失败'
  managed_verify_data || fail '原数据目录缺失或实例归属不匹配'
  managed_compose stop managed
  if ! host_privileged tar --numeric-owner --create --gzip --file - --directory "$data_dir" . > "$directory/data.tar.gz" ||
     ! host_privileged tar --numeric-owner --exclude='./host.sock' --create --gzip --file - --directory "$managed_root/native-state" . > "$directory/native-state.tar.gz" ||
     ! cp -- "$root/runtime.env" "$managed_root/config.yaml" "$managed_root/ingress.env" "$managed_root/initial" "$managed_active" "$directory/"; then
    status=1
  fi
  for item in project data-dir maintenance-project; do
    if [[ -f $root/.control/$item ]]; then
      if ! cp -- "$root/.control/$item" "$directory/$item"; then status=1; fi
      files+=("$item")
    fi
  done
  if ! (cd "$directory" && tar -tzf data.tar.gz >/dev/null && tar -tzf native-state.tar.gz >/dev/null &&
    sha256sum -- "${files[@]}" > checksums.txt && sha256sum --check --status checksums.txt); then status=1; fi
  if [[ -n $running ]] && ! managed_start; then fail "服务恢复失败，备份目录为 $directory"; fi
  ((status == 0)) || fail "完整备份未通过校验，已保留 $directory"
  printf '完整备份：%s\n' "$directory"
}

managed_network_configuration() {
  local origin origin_json= separator= origins=${configured_origins:-}
  local pattern='^https?://([a-zA-Z0-9.-]+|\[[a-fA-F0-9:]+\])(:[0-9]{1,5})?$'
  [[ $bind =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ || ( $bind == *:* && $bind =~ ^(\[[0-9a-fA-F:.]+\]|[0-9a-fA-F:.]+)$ ) ]] || fail '--bind 须为 IP 地址'
  if [[ $bind == *:* && $bind != \[* ]]; then bind="[$bind]"; fi
  for origin in ${public_origin:+"$public_origin"} "${additional_origins[@]}"; do
    [[ $origin =~ $pattern ]] || fail '入口必须是 HTTP(S) Origin'
    origin_json+="$separator\"$origin\""
    separator=,
  done
  [[ -z $origins || ${#additional_origins[@]} == 0 ]] || fail '请使用一种 CORS 配置方式'
  origins=${origins:-[$origin_json]}
  local site_origins=${configured_site_origins:-[]}
  for origin in "$origins" "$site_origins"; do
    [[ $origin == \[*\] && $origin != *\'* && $origin != *\$* && $origin != *$'\r'* && $origin != *$'\n'* ]] || fail 'Origin 配置需要一行 JSON 数组'
  done
  printf "WEB_BIND=%s\nPUBLIC_ORIGIN=%s\nALLOW_INSECURE_HTTP=%s\nALLOWED_ORIGINS='%s'\nSITE_ORIGINS='%s'\n" \
    "$bind" "$public_origin" "$allow_http" "$origins" "$site_origins" > "$work/network.env"
}

managed_fresh_install() {
  local token recorded saved_proxy staging=first managed_defer_image_store=true
  local managed_install_archive= managed_install_cache=
  local pending="$managed_root/install.pending"
  [[ $enable_web == false ]] || fail '托管容器自带网页升级入口，请省略 --enable-web-management'
  if [[ -f $pending ]]; then
    [[ ! -f $root/.control/current ]] || fail '旧实例请使用 migrate-managed'
    [[ ! -L $pending ]] || fail '托管安装记录不能是符号链接'
    { IFS= read -r recorded && IFS= read -r project && IFS= read -r data_dir && IFS= read -r layout &&
      IFS= read -r token && IFS= read -r saved_proxy; } < "$pending" || fail '托管安装记录不完整'
    [[ $recorded =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && $token =~ ^[a-f0-9]{64}$ && ( $layout == true || $layout == false ) ]] || fail '托管安装记录无效'
    valid_project "$project" && [[ $data_dir == "$(resolve_data_directory "$data_dir")" ]] || fail '托管安装布局无效'
    if [[ $layout == true ]]; then layout_owner=$(layout_fingerprint); fi
    [[ -z $requested_name || $requested_name == "$project" ]] || fail '重试应沿用原实例名'
    [[ -z $requested_data || $requested_data_dir == "$data_dir" ]] || fail '重试应沿用原数据目录'
    if [[ -z $trusted_proxy ]]; then trusted_proxy=$saved_proxy; fi
    [[ $version == latest || $version == "$recorded" ]] || fail '请用上次安装的候选版本重试'
    version=$recorded
    staging=resume
  else
    [[ ! -e $root/.control/project ]] || fail '已有实例，请使用 migrate-managed'
    preflight
  fi
  managed_lock
  if [[ -f $managed_active ]]; then printf '已使用托管容器。\n'; return 0; fi
  if [[ $staging == first ]]; then
    preflight
  fi
  managed_prepare_image "$staging"
  if [[ $staging == first ]]; then
    managed_network_configuration
    mkdir -p -- "$managed_root"
    token=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
    { printf '%s\n' "$managed_image_version" "$project" "$data_dir" "$layout" "$token" "$trusted_proxy"
      printf 'WEB_PORT=%s\nSETUP_TOKEN=%s\n' "$port" "$token"
      cat "$work/network.env"
    } > "$pending.new"
    mv -T -- "$pending.new" "$pending"
  fi
  if [[ -n $managed_install_archive ]]; then
    managed_save_install_archive "$managed_install_archive" "$managed_install_cache" || true
  fi
  [[ ! -f $root/.control/project || $(cat -- "$root/.control/project") == "$project" ]] || fail '托管安装记录与实例名冲突'
  mkdir -p -- "$root/backups"
  if [[ $layout == true ]]; then
    docker volume create --label "io.neocloud.release.owner=$layout_owner" "$project-instance" >/dev/null
    check_layout_owner || fail '实例名已被使用'
    printf '%s\n' "$data_dir" > "$root/.control/data-dir"
    project_for_root > "$root/.control/maintenance-project"
  fi
  if [[ ! -f $root/runtime.env ]]; then
    tail -n +7 "$pending" > "$root/runtime.env.new"
    mv -T -- "$root/runtime.env.new" "$root/runtime.env"
  fi
  printf '%s\n' "$project" > "$root/.control/project"
  printf '%s\n' "$token" > "$root/.control/setup-token"
  managed_store_image
  managed_install_manager
  if [[ ! -f $root/.control/data-initialized ]]; then
    [[ -d $data_dir ]] || mkdir -p -m 0700 -- "$data_dir"
    managed_volume initialize "$data_dir" "$layout_owner" || fail '无法准备空数据目录的归属和权限'
    touch -- "$root/.control/data-initialized"
  fi
  managed_prepare_instance "$managed_image_version"
  if [[ ! -f $managed_root/initialized ]]; then
    if [[ ${offline:-} == false ]]; then
      progress "准备应用整包 $managed_image_version，必要时从 GitHub 下载，验签后初始化数据库"
    fi
    managed_bootstrap --initialize-full "$managed_image_version" || fail '首次数据库初始化失败；请沿用实例目录重试'
    touch -- "$managed_root/initialized"
  fi
  if [[ ${offline:-} == false ]]; then
    progress '启动托管容器并等待服务就绪'
  fi
  managed_start "$managed_image_version" || fail '托管容器就绪检查失败；请沿用实例目录重试'
  managed_commit "$managed_install_cache"
  [[ $staging == first ]] || { port=$(sed -n 's/^WEB_PORT=//p' "$root/runtime.env"); bind=$(sed -n 's/^WEB_BIND=//p' "$root/runtime.env"); public_origin=$(sed -n 's/^PUBLIC_ORIGIN=//p' "$root/runtime.env"); }
  printf '安装完成。访问 %s/setup，设置令牌保存在 %s/.control/setup-token\n' "$(access_origin)" "$root"
}

managed_dispatch() {
  managed_wrapper_source=$release_source
  if [[ ! -f $managed_active ]]; then
    [[ $command_name == install ]] || fail '托管实例安装尚未完成，请重试 install'
    managed_fresh_install
    return
  fi
  read_install_layout
  require_layout_owner
  managed_select_image "$(cat -- "$managed_active")"
  case $command_name in
    status)
      printf '托管镜像：%s\n实例名：%s\n数据目录：%s\n' "$managed_image_version" "$project" "$data_dir"
      managed_compose ps --all managed
      managed_compose exec -T managed /app/neocloud-host --build-info || true ;;
    logs)
      local -a args=(logs --tail "$tail_lines")
      [[ $follow == false ]] || args+=(--follow)
      managed_compose "${args[@]}" managed ;;
    start|stop|restart)
      managed_lock
      if [[ $command_name != start ]]; then managed_compose stop managed; fi
      if [[ $command_name != stop ]]; then managed_start || fail '托管容器启动检查失败'; fi ;;
    install|migrate-managed) printf '已使用托管容器。应用更新请打开「系统更新」。\n' ;;
    update-runtime) managed_update_runtime ;;
    check-update|upgrade|rollback|enable-web-management)
      printf '请从站点「系统更新」执行此操作。\n' ;;
    backup) managed_backup ;;
    restore) fail '托管实例请按部署手册执行停服恢复' ;;
    *) fail '此命令适用于双镜像实例，托管实例使用「系统更新」' ;;
  esac
}
