#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
[[ $# == 1 ]] || { printf '用法：%s 输出文件\n' "$0" >&2; exit 2; }
{
  printf '#!/usr/bin/env bash\n'
  cat "$root/scripts/docker-managed.sh" "$root/scripts/docker-managed-migration.sh"
  tail -n +2 "$root/install.sh"
} > "$1"
