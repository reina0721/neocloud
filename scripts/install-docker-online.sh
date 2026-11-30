#!/usr/bin/env bash
# NeoCloud 正式版在线安装入口。实例安装、迁移和管理交给已验签的 Release 安装器。
set -euo pipefail

fail() { printf '[NeoCloud] 错误：%s\n' "$*" >&2; exit 1; }
progress() { printf '[NeoCloud] %s\n' "$*" >&2; }

tag=v0.4.3
mode=install
case ${1:-} in
  plan|wizard) mode=$1; shift ;;
esac
options=()
while [[ $# -gt 0 ]]; do
  case $1 in
    -h|--help)
      printf '用法：bash install-docker-online.sh [plan|wizard] [--version vX.Y.Z] [安装选项...]\n默认安装 %s，Web 端口 4180。可通过 --port、--bind、--dir 等选项调整。\n' "$tag"
      exit 0 ;;
    --version)
      [[ ${2:-} =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail '--version 需要正式标签，如 v0.4.3'
      tag=$2; shift 2 ;;
    *) options+=("$1"); shift ;;
  esac
done

[[ $(uname -s) == Linux ]] || fail '在线安装支持 Linux，请在目标服务器执行。'
[[ $EUID == 0 ]] || fail '请用 sudo -H bash 或在 root 的 Bash 终端执行。'
# shellcheck disable=SC1091
. /etc/os-release
case "${ID:-}:${VERSION_ID:-}" in
  debian:12|debian:13|ubuntu:22.04|ubuntu:24.04|ubuntu:26.04) ;;
  *) fail '自动安装依赖适用于 Debian 12/13 和 Ubuntu 22.04/24.04/26.04，其他发行版请参考部署手册。' ;;
esac
arch=$(dpkg --print-architecture)
case $arch in
  amd64) cosign_sha=c3b4f5410e608af03a5eb0aaac84a4313d8da131248e08ff1759ac70c79d1644 ;;
  arm64) cosign_sha=426193b4c5da4d4d643e822f48fe0cc8a476ca1782a272704831f5a0cef716d7 ;;
  *) fail 'NeoCloud Docker 正式包支持 amd64 和 arm64。' ;;
esac

work=$(mktemp -d)
trap 'rm -rf -- "$work" || progress "无法清理临时目录：$work"' EXIT
export DEBIAN_FRONTEND=noninteractive
curl_opts=(-fsSL --proto '=https' --proto-redir '=https')
apt_ready=false
prepare_apt() {
  if [[ $apt_ready == false ]]; then
    apt-get update
    apt_ready=true
  fi
}
install_apt() {
  prepare_apt
  apt-get install -y --no-remove "$@"
}

missing_tools=false
for tool in curl sha256sum cmp grep gzip ss awk sed tar flock mountpoint; do
  command -v "$tool" >/dev/null || missing_tools=true
done
if [[ $missing_tools == true || ! -s /etc/ssl/certs/ca-certificates.crt ]]; then
  progress '安装系统依赖'
  install_apt ca-certificates curl coreutils diffutils grep gzip iproute2 mawk sed tar util-linux
fi

compose_ready() {
  local version
  version=$(docker compose version --short 2>/dev/null) &&
    dpkg --compare-versions "${version#v}" ge 2.20
}
docker_packages_available() {
  local package
  for package in "$@"; do
    # APT 可能识别其他软件包引用的名称，但没有可安装的候选版本。
    LC_ALL=C apt-cache policy "$package" |
      awk '$1 == "Candidate:" && NF == 2 && $2 != "(none)" { found = 1 } END { exit !found }' || return 1
  done
}
docker_packages=()
if ! command -v docker >/dev/null; then
  docker_packages=(docker-ce docker-ce-cli containerd.io docker-compose-plugin)
elif ! compose_ready; then
  docker_packages=(docker-compose-plugin)
fi
if [[ ${#docker_packages[@]} -gt 0 ]]; then
  progress '安装 Docker 或 Compose'
  prepare_apt
  if ! docker_packages_available "${docker_packages[@]}"; then
    docker_repo="https://download.docker.com/linux/$ID"
    docker_sources=/etc/apt/sources.list.d/docker.sources
    [[ ! -e $docker_sources && ! -L $docker_sources ]] || fail "现有 $docker_sources 未提供所需软件包，请检查 Docker 软件源。"
    progress '添加 Docker 官方软件源'
    curl "${curl_opts[@]}" "$docker_repo/gpg" -o "$work/docker.asc"
    install -d -m 0755 /etc/apt/keyrings
    install -m 0644 "$work/docker.asc" /etc/apt/keyrings/docker.asc
    cat > "$docker_sources" <<EOF
Types: deb
URIs: $docker_repo
Suites: $VERSION_CODENAME
Components: stable
Architectures: $arch
Signed-By: /etc/apt/keyrings/docker.asc
EOF
    apt-get update
    docker_packages_available "${docker_packages[@]}" || fail "Docker 官方源未提供所需软件包，请检查 $docker_sources 和上面的 APT 输出。"
  fi
  install_apt "${docker_packages[@]}"
fi
if [[ ${docker_packages[0]:-} == docker-ce ]]; then
  systemctl enable --now docker
elif ! docker info >/dev/null 2>&1; then
  systemctl start docker
fi
docker info >/dev/null || fail '无法访问本机 Docker，请检查 Docker 服务。'
compose_ready || fail '需要 Docker Compose 2.20 或更新版本。'

cosign_version=v2.6.5
cosign=/usr/local/bin/cosign-$cosign_version
if [[ ! -x $cosign ]] || ! printf '%s  %s\n' "$cosign_sha" "$cosign" | sha256sum --check --status; then
  progress "安装签名验证工具 Cosign $cosign_version"
  curl "${curl_opts[@]}" "https://github.com/sigstore/cosign/releases/download/$cosign_version/cosign-linux-$arch" -o "$work/cosign"
  (cd "$work" && printf '%s  %s\n' "$cosign_sha" cosign | sha256sum --check --strict)
  install -d -m 0755 /usr/local/bin
  install -m 0755 "$work/cosign" "$cosign"
fi
if [[ ! -e /usr/local/bin/cosign && ! -L /usr/local/bin/cosign ]]; then
  ln -s "$cosign" /usr/local/bin/cosign
fi

progress "下载并验证 NeoCloud $tag 安装器"
release="https://github.com/reina0721/neocloud/releases/download/$tag"
for asset in install.sh checksums.txt checksums.txt.sigstore.json; do
  curl "${curl_opts[@]}" "$release/$asset" -o "$work/$asset" || fail "下载 $tag 的 $asset 失败，请检查网络及正式版附件。"
done
"$cosign" verify-blob --new-bundle-format --bundle "$work/checksums.txt.sigstore.json" \
  --certificate-identity "https://github.com/reina0721/neocloud/.github/workflows/release.yml@refs/tags/$tag" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com "$work/checksums.txt" || fail '正式版签名验证失败。'
digest=$(awk '$2 == "install.sh" {print $1}' "$work/checksums.txt")
[[ $digest =~ ^[0-9a-f]{64}$ ]] || fail '正式版摘要清单缺少有效的 install.sh 记录。'
(cd "$work" && printf '%s  %s\n' "$digest" install.sh | sha256sum --check --strict)

args=()
case $mode in
  install) args=(install --port 4180) ;;
  plan) args=(plan --check --port 4180) ;;
esac
NEOCLOUD_COSIGN="$cosign" bash "$work/install.sh" "${args[@]}" --version "$tag" "${options[@]}"
