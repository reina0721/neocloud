#!/usr/bin/env bash
# 将运行原生整包的单一平台镜像打包为 Docker 发布附件。
set -Eeuo pipefail
umask 022

stage=''
probe=''
archive_tmp=''

fail() { printf '错误：%s\n' "$*" >&2; exit 1; }

docker_local() {
  if [[ ${NEOCLOUD_DOCKER_SUDO:-0} == 1 ]]; then
    sudo -n docker "$@"
  else
    docker "$@"
  fi
}

cleanup() {
  local status=$?
  if [[ -n $probe ]]; then docker_local container rm "$probe" >/dev/null 2>&1 || true; fi
  if [[ -n $archive_tmp ]]; then rm -f -- "$archive_tmp" || true; fi
  rm -rf -- "$stage" || true
  return "$status"
}

main() {
  local root version='' arch='' out='' source=''
  root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
  while [[ $# -gt 0 ]]; do
    case $1 in
      --version|--arch|--out|--managed-image)
        [[ -n ${2:-} && $2 != --* ]] || fail "$1 需要参数"
        case $1 in
          --version) version=$2 ;;
          --arch) arch=$2 ;;
          --out) out=$2 ;;
          --managed-image) source=$2 ;;
        esac
        shift 2
        ;;
      *) fail "未知参数：$1" ;;
    esac
  done
  [[ $version =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ && $arch =~ ^(amd64|arm64)$ ]] ||
    fail '需要 --version vX.Y.Z --arch amd64|arm64'
  out=$(realpath -m "${out:-$root/dist/docker}")
  mkdir -p -- "$out"

  local commit ref identity
  commit=$(git -C "$root" rev-parse HEAD)
  ref="neocloud-managed:$version-$arch"
  if [[ -z $source ]]; then
    docker_local buildx build --platform "linux/$arch" --load \
      --file "$root/Dockerfile.managed" --build-arg VERSION="$version" --build-arg COMMIT="$commit" \
      --build-arg BUILD_TIME="$(date -u +%FT%TZ)" --tag "$ref" "$root"
  fi
  identity=$(docker_local image inspect --format '{{.Os}}|{{.Architecture}}|{{index .Config.Labels "org.opencontainers.image.version"}}|{{index .Config.Labels "org.opencontainers.image.revision"}}' "${source:-$ref}")
  [[ $identity == "linux|$arch|$version|$commit" ]] || fail "镜像 ${source:-$ref} 的平台、版本或源码不匹配"
  if [[ -n $source && $source != "$ref" ]]; then docker_local image tag "$source" "$ref"; fi

  local archive config_id
  stage=$(mktemp -d)
  trap cleanup EXIT
  # 从未启动的镜像容器中读取 ELF，平台核验不依赖模拟环境。
  probe=$(docker_local container create --platform "linux/$arch" "$ref")
  docker_local container cp "$probe:/app/neocloud-host" "$stage/neocloud-host"
  docker_local container cp "$probe:/usr/bin/cosign" "$stage/cosign"
  node "$root/scripts/verify-elf-platform.mjs" "$stage/neocloud-host" "$arch"
  node "$root/scripts/verify-elf-platform.mjs" "$stage/cosign" "$arch"
  docker_local container rm "$probe" >/dev/null
  probe=''

  cp "$root/compose.managed.yaml" "$stage/compose.yaml"
  docker_local image save "$ref" > "$stage/images.tar"
  config_id=$(node "$root/scripts/docker-image-config-id.mjs" "$stage/images.tar" "$ref" "$arch")
  printf 'MANAGED_IMAGE=%s\n' "$ref" > "$stage/images.env"
  printf 'FORMAT=1\nNETWORK=1\nENTRYPOINT=1\nINSTANCE_LAYOUT=1\nOFFLINE_MAINTENANCE=1\nVERSION=%s\nARCH=%s\nCOMMIT=%s\nMANAGED_IMAGE=%s\nMANAGED_ID=%s\n' \
    "$version" "$arch" "$commit" "$ref" "$config_id" > "$stage/manifest.txt"
  archive="neocloud_${version}_linux_${arch}_docker-managed.tar.gz"
  archive_tmp=$(mktemp -- "$out/.$archive.XXXXXXXX")
  tar --create --gzip --file "$archive_tmp" --directory "$stage" compose.yaml images.tar images.env manifest.txt
  chmod 0644 "$archive_tmp"
  mv -f -- "$archive_tmp" "$out/$archive"
  archive_tmp=''
  printf '已生成 %s\n' "$out/$archive"
}

main "$@"
