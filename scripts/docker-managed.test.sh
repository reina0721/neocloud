#!/usr/bin/env bash
# 用受控依赖检验安装恢复、Compose 输入和 HTTPS 入口探测。
set -euo pipefail
source "$(dirname -- "${BASH_SOURCE[0]}")/docker-managed.sh"
base=$(mktemp -d)
trap 'rm -rf -- "$base"' EXIT

fail() { printf '%s\n' "$*" >&2; exit 1; }
valid_project() { [[ $1 == "$project" ]]; }
resolve_data_directory() { [[ $1 == "$data_dir" ]] && printf '%s\n' "$1"; }
managed_prepare_image() {
  managed_image_version=$version
  work=$(mktemp -d "$base/work.XXXXXXXX")
}
managed_install_manager() { :; }
managed_store_image() { :; }
managed_volume() { [[ $1 == initialize && $2 == "$data_dir" ]]; }
managed_lock() { mkdir -p -- "$root/.control"; }
preflight() { :; }
managed_prepare_instance() { :; }
managed_bootstrap() { [[ $1 == --initialize-full && $2 == "$version" ]]; }
managed_commit() { printf '%s\n' "$managed_image_version" > "$managed_active"; }
access_origin() { printf 'http://127.0.0.1:%s\n' "$port"; }

root="$base/instance"
managed_root="$root/.control/managed-runtime"
managed_active="$managed_root/active"
data_dir="$root/data"
project=isolated
version=v1.0.0
port=4180 bind=127.0.0.1 allow_http=true public_origin=
enable_web=false layout=false layout_owner= requested_name= requested_data= trusted_proxy=
additional_origins=()
configured_origins='["https://reader.example.com"]'
configured_site_origins='["https://drive.example.com"]'

if (managed_start() { return 1; }; managed_fresh_install) > "$base/first.log" 2>&1; then
  fail '首轮测试应在容器就绪前中断'
fi
test ! -f "$managed_active"
test -f "$managed_root/install.pending"
test -f "$managed_root/initialized"
grep -Fxq "SITE_ORIGINS='$configured_site_origins'" "$root/runtime.env"
token=$(cat -- "$root/.control/setup-token")
cp -- "$root/runtime.env" "$base/original.env"

managed_start() { [[ $1 == "$version" ]]; }
managed_bootstrap() { fail '重试不应再次执行已完成的迁移'; }
managed_fresh_install > "$base/retry.log"
[[ $(cat -- "$root/.control/setup-token") == "$token" && $(cat -- "$managed_active") == "$version" ]]
cmp -- "$root/runtime.env" "$base/original.env"

managed_image_dir="$managed_root/images/$version"
arch=amd64
printf '%s\n' "$version" > "$managed_root/initial"
export MANAGED_IMAGE=other-image WEB_PORT=9999 COMPOSE_REMOVE_ORPHANS=true
docker() {
  [[ $MANAGED_IMAGE == "neocloud-managed:$version-$arch" && ! -v WEB_PORT &&
     $COMPOSE_REMOVE_ORPHANS == false && $COMPOSE_IGNORE_ORPHANS == true &&
     $NEOCLOUD_MANAGED_DATA_DIR == "$data_dir" ]]
}
managed_compose ps

https_origin=https://drive.example.com
expected_commit=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
csrf_token=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
https_status=401
work=$(mktemp -d "$base/probe.XXXXXXXX")
cookie_jar="$work/ingress-cookies"
printf 'PUBLIC_ORIGIN=%s\n' "$https_origin" > "$root/runtime.env"
curl() {
  case ${!#} in
    "$https_origin/api/host/v1/web-build")
      printf '{"buildId":"%s"}\n' "$expected_commit" ;;
    "$https_origin/api/console/v1/auth/csrf")
      [[ $* == *"--cookie-jar $cookie_jar --header Origin: $https_origin "* ]] || return 1
      printf '%s\n' "$csrf_token" > "$cookie_jar"
      printf '{"token":"%s"}\n' "$csrf_token" ;;
    "$https_origin/api/console/v1/deployment/native-update/jobs")
      [[ $(cat -- "$cookie_jar") == "$csrf_token" && $* == *"--cookie $cookie_jar "* &&
         $* == *"--header Origin: $https_origin --header X-CSRF-Token: $csrf_token "* && $* == *"--data {} "* ]] || return 1
      printf '%s' "$https_status" ;;
    *) return 1 ;;
  esac
}
managed_verify_migrated_ingress "$expected_commit"
https_status=403
if managed_verify_migrated_ingress "$expected_commit" 2> "$base/https-probe.log"; then
  fail '原 HTTPS 入口返回 403 时不能确认迁移'
fi
grep -Fq 'HTTP 403，预期为 401' "$base/https-probe.log"
printf '托管安装恢复、Compose 输入及 HTTPS 入口检查通过。\n'
