#!/usr/bin/env bash
# NeoCloud 正式版在线安装入口。实例安装、迁移和管理交给已验签的 Release 安装器。
set -euo pipefail

fail() { printf '[NeoCloud] 错误：%s\n' "$*" >&2; exit 1; }
progress() { printf '[NeoCloud] %s\n' "$*" >&2; }

repository=https://github.com/reina0721/neocloud
stable_tag='^v[0-9]+\.[0-9]+\.[0-9]+$'
tag=
mode=install
requires_cosign=false
case ${1:-} in
  plan) mode=$1; shift ;;
  wizard) mode=$1; requires_cosign=true; shift ;;
esac
options=()
while [[ $# -gt 0 ]]; do
  case $1 in
    -h|--help)
      cat <<'HELP'
bash install-docker-online.sh [plan|wizard] [--version vX.Y.Z] [安装选项...]
默认非交互安装最新正式版，Web 端口 4180。可通过 --port、--bind、--dir 等选项调整。
plan 检查部署条件并显示计划。wizard 交互选择安装目录、监听地址和是否启用网页运维。
可传入 --enable-web-management 直接选择网页运维。向导及网页运维需要已安装的 Cosign。
HELP
      exit 0 ;;
    --version)
      [[ ${2:-} =~ $stable_tag ]] || fail '--version 需要 vX.Y.Z 格式的正式标签'
      tag=$2; shift 2 ;;
    --enable-web-management) requires_cosign=true; options+=("$1"); shift ;;
    *) options+=("$1"); shift ;;
  esac
done

[[ $(uname -s) == Linux ]] || fail '在线安装支持 Linux，请在目标服务器执行。'
command -v docker >/dev/null ||
  fail '请先安装 Docker Engine。安装说明：https://docs.docker.com/engine/install/'
compose_version=$(docker compose version --short 2>/dev/null) ||
  fail '请先安装 Docker Compose 插件。安装说明：https://docs.docker.com/compose/install/linux/'
[[ $compose_version =~ ^v?([0-9]+)\.([0-9]+)(\.|$) ]] ||
  fail "无法识别 Docker Compose 版本：$compose_version"
(( 10#${BASH_REMATCH[1]} > 2 || (10#${BASH_REMATCH[1]} == 2 && 10#${BASH_REMATCH[2]} >= 20) )) ||
  fail '请先升级至 Docker Compose 2.20 或更新版本。安装说明：https://docs.docker.com/compose/install/linux/'
docker_os=$(docker info --format '{{.OSType}}') ||
  fail '无法连接 Docker。请确认 Docker 服务已启动，且当前账户可访问。'
endpoint=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')} ||
  fail '无法读取 Docker 连接地址。请运行 docker context inspect 检查当前配置。'
[[ $endpoint == unix://* && $docker_os == linux ]] || fail '请使用本机 Unix socket 上的 Linux Docker Engine。'

for tool in curl sha256sum cmp grep gzip ss awk sed tar flock mountpoint realpath od tr; do
  command -v "$tool" >/dev/null || fail "请先安装系统命令 $tool，再重试。"
done

case $(uname -m) in
  x86_64|amd64)
    arch=amd64
    cosign_sha=c3b4f5410e608af03a5eb0aaac84a4313d8da131248e08ff1759ac70c79d1644 ;;
  aarch64|arm64)
    arch=arm64
    cosign_sha=426193b4c5da4d4d643e822f48fe0cc8a476ca1782a272704831f5a0cef716d7 ;;
  *) fail 'NeoCloud Docker 正式包支持 amd64 和 arm64。' ;;
esac

cosign_version=v2.6.5
cosign=$(command -v "${NEOCLOUD_COSIGN:-cosign}") || cosign=
[[ -z ${NEOCLOUD_COSIGN:-} || -n $cosign ]] || fail '请检查 NEOCLOUD_COSIGN 指定的可执行文件。'
# 网页维护服务需要在安装结束后继续访问 Cosign。
[[ -n $cosign || $requires_cosign == false ]] ||
  fail '请先安装 Cosign，再使用向导或启用网页运维。安装说明：https://docs.sigstore.dev/cosign/system_config/installation/'

curl_opts=(-fsSL --proto '=https' --proto-redir '=https')
if [[ -z $tag ]]; then
  progress '解析最新正式版'
  location=$(curl "${curl_opts[@]}" --connect-timeout 15 --max-time 120 --output /dev/null \
    --write-out '%{url_effective}' "$repository/releases/latest") ||
    fail '无法取得最新正式 Release；请确认项目已发布稳定版，或指定 --version'
  tag=${location##*/}
  [[ $tag =~ $stable_tag && $location == "$repository/releases/tag/$tag" ]] ||
    fail 'Release 重定向地址不符合预期；请指定正式版 --version'
fi

export TMPDIR=${TMPDIR:-/var/tmp}
work=$(mktemp -d -- "$TMPDIR/neocloud-bootstrap.XXXXXXXX") ||
  fail "无法在 $TMPDIR 创建安装暂存目录；请将 TMPDIR 指向可写且空间充足的磁盘目录。"
trap 'rm -rf -- "$work" || progress "无法清理临时目录：$work"' EXIT
if [[ -z $cosign ]]; then
  progress "临时下载签名验证工具 Cosign $cosign_version"
  cosign="$work/cosign"
  curl "${curl_opts[@]}" "https://github.com/sigstore/cosign/releases/download/$cosign_version/cosign-linux-$arch" -o "$cosign"
  (cd "$work" && printf '%s  %s\n' "$cosign_sha" cosign | sha256sum --check --strict)
  chmod 700 "$cosign"
fi

progress "下载并验证 NeoCloud $tag 安装器"
release="$repository/releases/download/$tag"
for asset in install.sh checksums.txt checksums.txt.sigstore.json; do
  curl "${curl_opts[@]}" "$release/$asset" -o "$work/$asset" || fail "下载 $tag 的 $asset 失败，请检查网络及正式版附件。"
done
"$cosign" verify-blob --new-bundle-format --bundle "$work/checksums.txt.sigstore.json" \
  --certificate-identity "$repository/.github/workflows/release.yml@refs/tags/$tag" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com "$work/checksums.txt" || fail '正式版签名验证失败。'
digest=$(awk '$2 == "install.sh" {print $1}' "$work/checksums.txt")
[[ $digest =~ ^[0-9a-f]{64}$ ]] || fail '正式版摘要清单缺少有效的 install.sh 记录。'
(cd "$work" && printf '%s  %s\n' "$digest" install.sh | sha256sum --check --strict)

args=()
case $mode in
  install) args=(install --port 4180) ;;
  plan) args=(plan --check --port 4180) ;;
  wizard) args=(--port 4180) ;;
esac
NEOCLOUD_COSIGN="$cosign" bash "$work/install.sh" "${args[@]}" --version "$tag" "${options[@]}"
