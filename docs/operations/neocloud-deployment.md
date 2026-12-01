# NeoCloud 安装与部署

## Release 下载版安装与升级

### 安装指定正式版

在联网的 Linux（amd64、arm64）服务器上，先安装并启动 Docker Engine，准备 Compose 2.20 或更新版本和 `curl`。运行下面的命令验签并安装最新的 NeoCloud 正式版，脚本按签名清单选择可用的部署方式。缺少依赖时会提示所需工具。[安装 Docker](https://docs.docker.com/engine/install/) · [安装 Compose](https://docs.docker.com/compose/install/linux/) · [最新正式版](https://github.com/reina0721/neocloud/releases/latest)

```bash
curl -fsSLo neocloud-install.sh https://raw.githubusercontent.com/reina0721/neocloud/main/scripts/install-docker-online.sh && sudo -H bash ./neocloud-install.sh
```

1. 安装完成后，打开 `http://服务器IP:4180/setup`。
2. 在服务器上执行 `sudo cat /root/neocloud/.control/setup-token`，将令牌填入设置页并创建管理员。设置令牌仅交给负责初始化的管理员。

已用 root 登录时，可把 `sudo -H bash` 改成 `bash`，令牌路径以安装输出为准。系统缺少 `curl` 时，先运行 `sudo apt-get update && sudo apt-get install -y curl`。

首次设置提交后若页面提示无法确认管理员是否已创建，点击「检查设置状态」。实例已初始化时，页面提供登录入口。仍待初始化时，可以用保留的填写内容重试创建。

如果 4180 已占用，运行 `sudo -H bash ./neocloud-install.sh --port 4280`，然后通过 4280 打开设置页。要通过 SSH 隧道或本机 HTTPS 反向代理访问，可加 `--bind 127.0.0.1`。[远程访问与 HTTPS](#远程访问与-https)

安装中断时可用原命令重试。需要重现同一版安装时，用 `--version vX.Y.Z` 指定完整的正式标签。普通安装可使用已有 Cosign，或在本次运行的临时目录中下载并校验 Cosign 2.6.5，验签后执行 Release 安装器。启用双镜像宿主网关或执行需要验签的宿主机维护命令前，请安装可持续使用的 Cosign。[查看安装脚本](../../scripts/install-docker-online.sh) · [安装 Cosign](https://docs.sigstore.dev/cosign/system_config/installation/)

托管容器安装后可直接在「系统更新」维护。需要双镜像宿主网关时，可在首次安装命令末尾追加 `--enable-web-management`，或使用 `wizard --runtime legacy` 在向导中选择。启用后由宿主网关接管原 Web 端口，沿用同一套 Compose 的 Web 和 Go 服务。[网页运维的系统要求和访问条件](#网页运维)

保留原 CloudDrive 实例的数据和配置。安装 NeoCloud 时选择独立的目录、数据位置与端口。Windows 和 Linux 还可以运行[原生整包](backend-archive.md#运行原生-go-与-web-整包)或[从源码构建 Go 与 Node 本机包](#构建与进程)。Linux 服务器也可[在本机构建 Docker 镜像](#从源码部署)。

| 项目 | 上例的实际位置或名称 |
| --- | --- |
| 安装目录和管理入口 | `/root/neocloud/`（以 root 家目录为准），日常管理使用其中的 `install.sh` |
| 数据与备份 | 安装目录下的 `data/` 包含 `app.db`、`storage/` 和 `transfers/`，挂载到 `/app/.data`。备份在安装目录下的 `backups/` |
| Compose 项目 | `neocloud-<安装目录 SHA-256 的前 12 位>`，以解析后的绝对路径派生 |
| 容器和网络 | 托管版使用 `<项目>-managed-1`。双镜像版使用 `<项目>-backend-1` 和 `<项目>-web-1`。网络为 `<项目>_default` |
| 镜像 | 托管版为 `neocloud-managed:<版本>-<架构>`。双镜像版为 `neocloud-api:<版本>-<架构>` 和 `neocloud-web:<版本>-<架构>` |
| 端口 | 宿主机 `0.0.0.0:4180` 映射到托管 Web `8080/tcp` 或双镜像 Web `4173/tcp`。管理端口留在容器内部 |

#### 安装参数

| 参数 | 默认值 | 用途 |
| --- | --- | --- |
| `--dir DIR` | `~/neocloud` | 保存安装脚本、配置、备份与部署记录。相对路径以当前目录为基准 |
| `--name NAME` | 从安装目录派生 | 指定 Compose 项目名，影响容器、网络和名称保留卷。需要 `INSTANCE_LAYOUT=1` |
| `--data-dir DIR` | 安装目录的 `data/` | 指定持久化路径。相对路径以安装目录为基准。需要 `INSTANCE_LAYOUT=1` |
| `--bind IP` | `0.0.0.0` | 宿主机监听 IP。`127.0.0.1` 仅供本机、SSH 隧道或本机反向代理。IPv6 例如 `[::1]` |
| `--port PORT` | 一键命令 `4180`，Release 安装器 `4173` | 宿主机 Web 端口，范围 1024–65535 |
| `--public-url ORIGIN` | 空 | 浏览器使用的可选公开地址，例如 `https://drive.example.com`。只接受 HTTP(S) 根 Origin，省略路径、尾斜杠、查询、片段及凭据 |
| `--allow-origin ORIGIN` | 无额外 Origin | 单次允许一个精确的跨域 Origin，可重复，支持最多 32 项 Origin 配置（包含显式公开地址）。同源网页通常省略 |
| `--allow-http` | 无 HTTPS 公开地址时允许 HTTP | 显式使用 HTTP Cookie 模式。公网 HTTPS 部署填 HTTPS 地址并省略此参数 |
| `--version TAG` | 在线为最新正式标签，离线读 `version.txt` | 指定附件齐全的正式标签 |
| `--runtime managed\|legacy` | 在线入口按签名附件选择，直接运行 Release 安装器默认 `legacy` | 明确选择托管镜像或双镜像版 |
| `--release-dir DIR` | 在线下载 | 读取目标机已有的 Release 附件，启用本地安装或更新路径。参见[离线安装](#自动化与离线安装) |
| `--trust-dir DIR` | 实例已保存的信任目录 | 指定独立准备的 Sigstore 信任目录。首次签名离线安装需显式提供 |
| `--wait-timeout SECONDS` | `120` | 安装器等待启动就绪的秒数，范围 5–600 |
| `--yes`、`-y` | 交互式向导 | 省略子命令时可跳过向导，使用默认或显式参数安装。`install` 子命令本身即可非交互运行 |
| `--enable-web-management` | 关闭 | 双镜像版启用同址网页维护。需要 systemd、Cosign 和宿主机管理权限 |
| `--trusted-proxy IP` | 无 | HTTPS 反代实际直接连接托管容器或旧维护网关的 IP |

### 自定义实例与安装检查

自定义实例需要归档声明 `INSTANCE_LAYOUT=1`。下载在线安装入口后，可以在执行时指定实例名、安装目录、数据路径和端口。

```bash
sudo -H bash ./neocloud-install.sh --name cloud-main --dir /opt/neocloud-main \
  --data-dir /mnt/cloud-data/cloud-main --bind 127.0.0.1 --port 44180
```

本例在 `http://127.0.0.1:44180/setup` 设置实例，令牌位于 `/opt/neocloud-main/.control/setup-token`。项目名以小写字母或数字开头，最多 40 个字符，可含小写字母、数字、下划线和短横线。名称保留卷 `cloud-main-instance` 在容器停止后仍保留实例名称。相同版本和架构的实例共用镜像。

首次安装使用可创建或为空的专用数据目录。独立数据盘使用挂载点下的子目录。数据目录不能是挂载点本身、安装目录或安装目录的上级。项目名与解析后的数据位置在安装后固定，升级沿用此实例的真实路径。第二个实例需要独立的安装目录、数据路径、项目名和空闲端口。

在线入口可在脚本名后加 `plan`，检查依赖、部署参数、Docker 资源与本机端口，无需创建实例。直接使用 Release 安装器时，`plan` 显示名称、路径与端口映射，无需连接 Docker 或写入安装目录。使用 `--version` 或带有 `version.txt` 的 `--release-dir` 时可离线预览。`plan --check` 额外通过本机 Docker 和 `ss` 检查项目名、数据目录和端口冲突。若曾显式传入不同的安装参数，请按状态输出中的实际实例与路径管理。

容器和镜像按计划选定的部署方式显示。托管模式列出一个 `managed` 服务，双镜像模式列出 `backend` 和 `web` 服务。

### 安装向导

下载在线安装入口后，可执行 `sudo -H bash ./neocloud-install.sh wizard`，按提示确认安装目录和监听地址。双镜像向导需要已安装的 Cosign，并可选择启用宿主网关。向导默认使用运行账户的 `~/neocloud`、`0.0.0.0:4180`。需要其他端口时，在命令末尾加 `--port`。安装中断后，可用向导中确认的目录和原版本重新运行安装命令。[安装 Cosign](https://docs.sigstore.dev/cosign/system_config/installation/)

### 托管容器

在线首次安装导入托管镜像后，还需准备对应版本的应用整包，必要时从 GitHub 下载。验签后初始化数据库。终端会报告整包准备和等待托管容器就绪的阶段。

已有安装记录的在线新装可用相同目录和正式版本重试。安装器重新核验签名和已保存镜像归档的摘要。本地镜像身份相符时跳过展开镜像数据和重复导入。安装完成后清理安装缓存。

系统所有者在「系统更新」检查、升级或兼容回退。容器内的 `neocloud-host` 下载并验签 `managed-full` 附件，排空旧请求并成对切换 Go 和 Web。应用升级期间沿用容器，交接超出等待预算的请求可能收到带重试提示的 503。`install.sh status` 分别显示托管镜像和实际程序版本。需要换宿主程序或基础镜像时，执行 `install.sh update-runtime --version vX.Y.Z`。[原生整包的升级与回退](backend-archive.md#更新与备份恢复)

演示站的 Linux amd64 应用整包按当前运行的版本与提交发布。所有者可以在「系统更新」确认框打开「查看发布与演示包」，核对发布说明中的升级来源，再填写对应的 `vX.Y.Z` 标签。「查询此版本的整包」会显示发布类型、当前平台的整包大小和所需附件是否齐全。确认升级后，宿主会下载并验签整包，同时核对当前版本和提交是否符合升级来源。留空继续查找通用正式版。[演示站发布范围](release.md#演示站发布)

切回系统更新页时若正在复查权限，确认框会保留同一账号已填写的版本，已提交的更新任务继续运行。复查暂时失败时可在当前窗口重试，权限恢复后再确认提交。切换账号或失去读取权限时会关闭原确认框。

版本已写入更新记录且当前任务已经结束时，面板会提示核对运行版本。可在同页对照 Go 与 Web 当前版本和该任务的目标版本，并打开「服务运行状态」查看就绪状态。

进行中的状态读取暂时失败时，面板会标明当前显示的是上次确认的进度，并继续读取。重新确认状态前，面板暂停提交升级、回退和取消。已提交的任务仍由宿主处理。提交回执丢失时，面板会重新读取，发现新任务后显示其实际进度，并保留请求未确认的说明。核对后仍可再次提交允许的操作。

升级失败时，面板可显示准备目标版本、备份与迁移或服务交接阶段。具体错误可通过当前宿主的本机更新状态查看。较早的宿主没有保存失败阶段时，未记录目标版本的升级仍会显示准备阶段提示。

指定托管正式标签可用 `bash scripts/deploy-docker.sh up --version vX.Y.Z --dir /opt/neocloud`。断网安装时，在发布附件目录准备与架构匹配的 `_docker-managed.tar.gz`、`_managed-full.zip`、`install.sh`、`version.txt`、`checksums.txt` 和 `checksums.txt.sigstore.json`，独立准备 Sigstore 信任目录。先按下面的离线流程核验安装器，再执行 `install.sh install --runtime managed --release-dir <附件目录> --trust-dir <信任目录>`。已有验签缓存的容器可离线重启。

#### 接管已有双镜像实例

支持同时公开发布了 Docker 包和同版本原生整包的正式实例。v0.4.3、v0.4.4 可直接接管。更早版本先按原安装器流程升级到可接管版本。下载本文开头的在线安装入口，在维护窗口执行下面的命令，目录使用原实例路径。

```bash
sudo -H bash ./neocloud-install.sh migrate-managed --dir /root/neocloud
```

脚本先预检当前版本和提交，再停止旧服务、校验完整备份，以相同应用版本启动托管容器。停止后会短暂复查 Compose 项目的应用和迁移容器。相关容器仍在运行或 Docker 无法确认状态时，接管会在创建备份前中止。保留原 Compose 项目名、SQLite、文件、传输暂存、端口和 `runtime.env`。使用 HTTPS 反代时，保留原代理地址和 Host 转发，确保 `PUBLIC_ORIGIN` 指向原站点，必要时用 `--trusted-proxy <容器看到的直连代理IP>` 指定精确地址。端口绑定为本机回环时，脚本可使用现有 Compose 网络的 IPv4 网关。切换后从原 HTTPS 地址核对页面和同源写入口。接管失败时，脚本会先停候选，再按原状态尝试启动旧服务。可用同一命令重试，已校验的迁移前备份留在 `backups/`。

部署脚本的 `--version` 选择托管镜像标签，初始应用仍使用旧实例版本。离线接管通过新版签名 `install.sh` 执行 `migrate-managed --release-dir <托管发布目录> --initial-release-dir <旧版整包发布目录> --trust-dir <信任目录> --offline`。源码构建及自行编写的 Compose 继续使用各自的部署流程。

#### 托管备份与恢复

`install.sh backup` 停服生成校验过的完整备份，包含数据归档、托管状态、配置及实例布局记录。运行中的实例在备份后恢复服务。将对应签名镜像归档与备份保存在实例之外。恢复前用 `sha256sum --check checksums.txt` 校验，在维护窗口停止本实例，另存当前数据、托管状态和配置。将备份中的 `data.tar.gz` 和 `native-state.tar.gz` 分别解到独立暂存目录，保留原文件所有权和权限。恢复记录中的托管镜像和配置，按原路径切换数据目录及 `.control/managed-runtime/native-state`，再启动并核对 Go、Web、账号登录和抽样文件。选择迁移前的旧格式恢复点时，使用对应双镜像版本和原恢复工具。[数据库迁移与回滚](migration-and-rollback.md)

### 自动化与离线安装

在线自动化可运行 `sudo -H bash ./neocloud-install.sh --version vX.Y.Z` 并传入实例参数。需要单独准备依赖的 Linux 或断网目标机，可按以下流程使用已验签的附件安装。安装器需要访问本机 Docker Unix socket、Compose 2.20 或更新版本和 Cosign。

安装和升级默认在 `/var/tmp` 暂存下载归档及解包后的 `images.tar`。临时目录需同时容纳这两份文件，Docker 存储还需可用空间导入镜像。使用 `df -h /var/tmp` 和 `df -i /var/tmp` 检查空间和 inode，使用 `docker info --format '{{.DockerRootDir}}'` 查看 Docker 存储目录。若需换到有充足空间的现有目录，可使用 `sudo -H env TMPDIR=/mnt/scratch bash ./neocloud-install.sh`。小容量的内存盘 `/tmp` 可能在解包阶段写满。新版安装器会分别显示解包阶段和 Docker 镜像导入输出。

先确认公开 Release 的 Assets 中列齐下载清单中的文件，并在下载和安装时输入同一正式标签。[GitHub Releases](https://github.com/reina0721/neocloud/releases)

1. 在目标机运行 `docker info --format '{{.OSType}}/{{.Architecture}}'` 确认架构。到可信的联网工作站安装 [Cosign](https://docs.sigstore.dev/cosign/system_config/installation/)，此示例使用项目发布工具的 `v2.6.5`。在联网的 Linux 工作站运行以下命令，将 `arch` 改为目标架构。准备目录应位于实例目录之外。

   ```bash
   (
     set -euo pipefail
     read -r -p '输入已确认附件齐全的 NeoCloud 正式标签：' tag
     [[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
     arch=amd64
     prepare="$PWD/neocloud-offline"
     release_base="https://github.com/reina0721/neocloud/releases/download/$tag"
     mkdir -p "$prepare/release" "$prepare/tools"
     for name in install.sh version.txt checksums.txt checksums.txt.sigstore.json \
       "neocloud_${tag}_linux_${arch}_docker.tar.gz" "neocloud-maintenance_${tag}_linux_${arch}"; do
       curl -fsSL --proto '=https' --proto-redir '=https' "$release_base/$name" -o "$prepare/release/$name"
     done
     curl -fsSL --proto '=https' --proto-redir '=https' \
       "https://raw.githubusercontent.com/reina0721/neocloud/$tag/scripts/prepare-offline-trust.sh" \
       -o "$prepare/tools/prepare-offline-trust.sh"
     bash "$prepare/tools/prepare-offline-trust.sh" "$prepare/sigstore-trust"
   )
   ```

   目标机也需要 Cosign。若其未预装，可从 [Cosign v2.6.5 附件](https://github.com/sigstore/cosign/releases/tag/v2.6.5)获取并校验目标架构的 `cosign-linux-amd64` 或 `cosign-linux-arm64`，放入 `tools/` 一起转移。目标机以 `sudo install -m 0755 <Cosign文件> /usr/local/bin/cosign` 安装，并执行 `cosign version` 检查。Sigstore bundle 使用 `trusted_root.json`。[信任准备脚本](../../scripts/prepare-offline-trust.sh) · [Cosign 离线验证](https://github.com/sigstore/cosign#air-gapped-verification)

2. 将 `release/` 与单独准备的 `sigstore-trust/` 转移到目标机。本例放在 `~/neocloud-offline/`。运行下列命令。在执行新下载的安装脚本前，先用信任根核验签名与已取得的四个附件摘要。签名身份绑定本例的正式标签，换版时同时更新 `tag`、附件和身份。

   ```bash
   (
     set -euo pipefail
     read -r -p '输入下载附件时使用的 NeoCloud 正式标签：' tag
     [[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
     arch=amd64
     assets="$HOME/neocloud-offline/release"
     trust="$HOME/neocloud-offline/sigstore-trust"
     cd "$assets"
     cosign verify-blob --bundle checksums.txt.sigstore.json \
       --offline --new-bundle-format --trusted-root "$trust/trusted_root.json" \
       --certificate-identity "https://github.com/reina0721/neocloud/.github/workflows/release.yml@refs/tags/$tag" \
       --certificate-oidc-issuer https://token.actions.githubusercontent.com checksums.txt
     for name in install.sh version.txt \
       "neocloud_${tag}_linux_${arch}_docker.tar.gz" "neocloud-maintenance_${tag}_linux_${arch}"; do
       digest=$(awk -v name="$name" '$2 == name {print $1}' checksums.txt)
       [[ $digest =~ ^[0-9a-f]{64}$ ]]
       printf '%s  %s\n' "$digest" "$name" | sha256sum --check --strict
     done
     bash "$assets/install.sh" install --dir "$HOME/neocloud" --bind 127.0.0.1 --port 4180 \
       --version "$tag" --release-dir "$assets" --trust-dir "$trust"
     "$HOME/neocloud/install.sh" status
   )
   ```

安装器再次校验签名、文件摘要、架构与归档，导入镜像并迁移数据库。带 `OFFLINE_MAINTENANCE=1` 的正式版会把信任材料和验证后的发布包保存到实例，供[离线检查与升级](#离线检查与升级)使用。首次设置地址、令牌位置与在线安装相同。

### 管理和更新

用一键入口安装的实例可运行 `sudo /root/neocloud/install.sh status` 查看状态。以下示例从安装账户的终端操作默认实例，使用自定义目录时替换路径。脚本根据自身位置定位实例，无须先 `cd`。

```bash
~/neocloud/install.sh                 # 管理菜单
~/neocloud/install.sh status
~/neocloud/install.sh logs --tail 100
~/neocloud/install.sh logs -f
~/neocloud/install.sh check-update
~/neocloud/install.sh backup
~/neocloud/install.sh stop
~/neocloud/install.sh start
~/neocloud/install.sh restart
```

`restart` 会应用修改后的配置并检查就绪状态。启用新版维护工具后，应用升级和宿主维护工具更新分别执行。相同版本不会重复迁移。重复安装不重建已有实例，目标目录非空且无实例标记时拒绝接管。不同实例使用独立 Compose project、配置和数据目录。

在线升级已有 NeoCloud 实例时，确认目标正式版比当前版本新且配套附件齐全，再用 `~/neocloud/install.sh upgrade --version "$tag"`，其中 `tag` 是已确认的正式标签。`update` 是同义命令。[GitHub Releases](https://github.com/reina0721/neocloud/releases)

#### 离线检查与升级

每个 NeoCloud 正式版本单独存放一个资产目录。需要更新已启用的宿主维护工具时，使用实际安装目录，并核对目标版本的签名资产与信任目录。

```bash
assets="$HOME/neocloud-offline/release"
trust="$HOME/neocloud-offline/sigstore-trust"
bash "$assets/install.sh" update-maintenance --dir "$HOME/neocloud" \
  --release-dir "$assets" --trust-dir "$trust"
```

之后可以直接检查、导入和升级。`check-update --release-dir` 检查指定目录的签名与归档，报告目标版本能否用于升级。导入会把验证过的发布包保存到实例，便于重复使用。

```bash
manager="$HOME/neocloud/install.sh"
next=/mnt/cloud-install/next-release
"$manager" check-update --release-dir "$next"
"$manager" import-release --release-dir "$next"
"$manager" check-update --offline
"$manager" upgrade --offline --version "$(cat "$next/version.txt")"
```

`check-update --offline` 列出已验证的本地正式版本。省略升级版本时，`upgrade --offline` 选择高于当前版本的最新本地正式包。没有较新的本地包时，命令检查当前版本镜像，必要时从已导入的同版本包恢复镜像，无须迁移。保留当前版本和上一版本的已校验附件。回退或恢复需要对应版本的本地镜像或已导入的签名发布包。

主目录结构：

```text
neocloud/
├── install.sh          # 本实例管理入口
├── runtime.env         # 用户配置，升级保留
├── data/               # 数据库、文件与传输暂存
├── releases/           # 已校验的版本编排和清单
├── backups/            # 数据库及配置备份
└── .control/           # 实例、当前版本、锁及设置令牌
```

### 高级应用配置

编辑本实例的 `runtime.env`，随后执行 `restart`。升级逐字保留已有配置；原有实例不会被改成新安装默认值。

| 变量 | 新安装默认值 | 用途 |
| --- | --- | --- |
| `WEB_BIND` | `0.0.0.0` | 宿主机监听 IP，IPv6 写作 `[::]` |
| `WEB_PORT` | `4173` | 宿主机 Web 端口，1024–65535 |
| `PUBLIC_ORIGIN` | 空 | Web Host 和 WebDAV 使用的部署公开地址；未设置时采用当前入口 |
| `ALLOW_INSECURE_HTTP` | `true` | HTTP Cookie 模式；HTTPS Cookie 策略设为 `false` |
| `ALLOWED_ORIGINS` | `'[]'` | 可选额外跨域白名单，JSON 精确 Origin 数组，不接受 `*` |
| `SITE_ORIGINS` | `'[]'` | 可在后台发布的站点地址，JSON Origin 数组。参见[站点信息](#站点信息) |
| `SETUP_TOKEN` | 随机生成 | 首次管理员创建令牌 |

首次安装仍兼容 `--public-url`、`--allow-origin`、`--allow-http` 高级参数；显式 HTTPS 地址且未提供 `--allow-http` 时使用 HTTPS Cookie。切换 Cookie 模式需重新登录，账号、文件与权限保留。

Web Host 校验外部 Host/Origin，并向 Go 转发内部同源请求；额外跨域 Origin 仍由显式白名单约束。Go 继续独立执行会话、权限和 CSRF 校验。WOPI 保留协议自身的票据验证。Web Host 覆盖客户端转发头；用于连接 URL 展示的元数据不参与鉴权、Cookie 策略或 DAV 目标授权。

安装包保持 `FORMAT=1`、`NETWORK=1` 和原五项文件集合。`ENTRYPOINT=1` 表示支持无固定外部地址的 Web 入口，`INSTANCE_LAYOUT=1` 表示支持自定义项目名或数据目录，`OFFLINE_MAINTENANCE=1` 表示有配套的离线维护工具。升级沿用已有实例的布局，并在停服前校验目标版本是否支持已用能力。签名、SBOM 与维护者发布验收见[发布说明](release.md)。

### 数据与升级失败

宿主机数据目录持久化数据库、文件和传输暂存，默认是安装目录中的 `data/`。容器内统一挂载到 `/app/.data`。`runtime.env` 保留应用配置与设置令牌，`.control/` 记录实例身份和当前版本，`releases/` 保留已校验的 Compose 与镜像清单。

升级先核对产物和配套镜像，再停服备份、执行迁移和兼容检查，最后启动并核对 `/readyz` 与 `/build` 版本。旧安装器执行 SQLite 备份。新版宿主维护工具在升级前创建完整恢复点。启动检查默认等待 120 秒。直接使用安装器升级可用 `--wait-timeout 180` 调整（5–600 秒）。

备份位于安装目录的 `backups/时间戳/`，包含 `database.tar`、`runtime.env`、原版本、实例标记和校验和。文件 Blob 留在数据目录中的 `storage/`，整机恢复须同时备份安装目录和实际数据目录。

新版宿主维护工具支持不启用网页运维的完整备份、兼容回退与恢复。`backup --full` 把数据库、文件、传输暂存和应用配置写入 `backups/full-<编号>/`。查看命令返回的恢复点编号或从状态输出中选取恢复点。

```bash
"$HOME/neocloud/install.sh" backup --full
"$HOME/neocloud/install.sh" rollback --offline
# 将 ID 替换为要恢复的完整恢复点编号。
"$HOME/neocloud/install.sh" restore --offline --backup-id ID --confirm-restore ID
```

下载或校验失败不会停止服务。备份失败不会执行目标迁移。后续失败会保留数据、候选版本和备份；只有旧镜像报告各迁移集精确兼容时才恢复旧服务。否则停止自动回退，按[迁移与回滚](migration-and-rollback.md)选择 forward-fix 或经所有者确认的备份恢复，不执行自动 `down`、删除版本记录或覆盖数据库。恢复前先停止实例、另存失败现场并校验备份，不在运行中的数据库上解包。

首次初始化失败的目录保留安装器标记，可以使用相同安装命令重试；dirty migration 等数据库问题仍必须先按迁移规范解决。任意管理操作均使用实例锁，拒绝并发安装、备份或升级。

## 安装 Docker 与系统依赖

Linux amd64 和 arm64 需要本机 Docker Engine 与 Docker Compose 2.20 或更新版本。源码构建还用到 Buildx 和 Git。以下在尚未安装 Docker 的 Ubuntu 24.04 上执行。已有 Docker 的主机先运行结尾的检查命令，升级或更换现有安装时按发行版的说明处理冲突包。[Ubuntu 安装说明](https://docs.docker.com/engine/install/ubuntu/) · [其他 Linux 发行版](https://docs.docker.com/engine/install/)

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git bash tar gzip coreutils util-linux iproute2
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF

sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
```

最后一条给当前用户 Docker 权限，权限等同于宿主机 root。结束 SSH 会话并重新登录，使新组成员身份生效。使用预先具备 Docker 权限的账户时可跳过添加用户组。[Docker 用户组说明](https://docs.docker.com/engine/install/linux-postinstall/)

```bash
docker info --format '{{.OSType}}/{{.Architecture}}'
docker compose version --short
docker buildx version
```

`linux/x86_64` 或 `linux/amd64` 对应 `amd64` 附件，`linux/aarch64` 或 `linux/arm64` 对应 `arm64` 附件。上述检查只访问本机 Docker。离线目标机可在准备期安装系统依赖，或提前转移适合目标系统和架构的 `.deb` 与依赖。[Docker 软件包安装](https://docs.docker.com/engine/install/ubuntu/#install-from-a-package)

## 从源码部署

在准备好[系统依赖](#安装-docker-与系统依赖)的 Linux 服务器上构建。首次构建需要访问 Docker Hub、Google Container Registry、Go 模块源和 npm 源，以获取基础镜像和依赖。Go、Node.js 与 pnpm 在构建容器中运行。

```bash
git clone --branch main https://github.com/reina0721/neocloud.git &&
  cd neocloud &&
  bash scripts/deploy-docker.sh plan &&
  bash scripts/deploy-docker.sh up
```

执行 `plan` 可在部署前核对计算出的路径、名称和端口。`up` 会检查实际资源冲突，再构建镜像。使用默认配置时，资源如下。

| 项目 | 默认值与用途 |
| --- | --- |
| 源码目录 | 当前源码所在的目录，也是构建输入 |
| 安装目录 | `~/neocloud-deploy`，保存部署配置和记录 |
| 配置和令牌 | 安装目录下的 `deploy.env` 保存用户编辑的配置，`.control/` 存放实例记录与首次设置令牌 `setup-token` |
| Compose 项目与网络 | `neocloud`、`neocloud_default` |
| 容器 | `neocloud-backend-1`、`neocloud-web-1`、一次性迁移容器 `neocloud-migrate` |
| 镜像 | `neocloud-api:local`、`neocloud-web:local` |
| 数据 | 新实例通过本地 Docker 卷 `neocloud-data`，将宿主机的 `~/neocloud-deploy/data/` 挂载到 Go 与迁移容器的 `/app/.data`，包含 SQLite `app.db`、用户文件 `storage/`、传输暂存 `transfers/` |
| 数据库备份 | 实例目录下的 `backups/` |
| 端口和访问地址 | 宿主 `0.0.0.0:4180` 转发至 Web 容器 `4173/tcp`，浏览器打开 `http://服务器IP:4180`。Go API 的 `8080` 与运维的 `9090` 通过容器网络访问 |

### 配置实例

复制[配置模板](../../deploy-docker.env.example)后，可在同一份文件里指定安装位置、数据位置、资源名称及访问方式。

```bash
cp deploy-docker.env.example deploy.env
# 编辑 deploy.env 后，先核对计划，再执行部署。
bash scripts/deploy-docker.sh plan --config ./deploy.env
bash scripts/deploy-docker.sh --config ./deploy.env
```

例如，要将安装文件和数据分别放到系统盘与数据盘，可以在 `deploy.env` 设置以下值。

```dotenv
INSTALL_DIR=/opt/neocloud
DATA_DIR=/mnt/cloud-data/neocloud
COMPOSE_PROJECT_NAME=neocloud
WEB_PORT=4180
```

| 参数 | 新实例默认值 | 用途 |
| --- | --- | --- |
| `INSTALL_DIR` | 空，使用 `~/neocloud-deploy` | 保存配置、备份和部署记录的宿主机目录。相对路径以提供的配置文件所在目录为基准。显式 `--dir` 优先 |
| `DATA_DIR` | `./data` | 数据的宿主机目录。相对路径以安装目录为基准，可填绝对路径，例如 `/mnt/cloud-data/drive`。实例独占该目录 |
| `COMPOSE_PROJECT_NAME` | `neocloud` | 决定容器、镜像、网络等资源名称。已有配置可继续使用旧键 `INSTANCE_NAME` |
| `WEB_BIND` | `0.0.0.0` | 宿主机监听 IP，IPv6 地址使用方括号 |
| `WEB_PORT` | `4180` | 浏览器访问的宿主机端口，范围为 1024–65535 |
| `PUBLIC_ORIGIN` | 空 | 可选的公开入口，例如 `https://drive.example.com`。填写完整 HTTP(S) Origin，无路径或尾斜杠 |
| `ALLOW_INSECURE_HTTP` | 空，随公开入口推断 | `PUBLIC_ORIGIN` 为 HTTPS 时使用 HTTPS Cookie。公开入口为空或为 HTTP 时允许 HTTP Cookie。可显式填 `true` 或 `false` |
| `ALLOWED_ORIGINS` | 空 | 可选的额外跨域访问白名单，填精确 Origin 的 JSON 数组，例如 `["https://reader.example.com"]` |
| `SITE_ORIGINS` | 空 | 可在后台发布的站点地址，填精确 Origin 的 JSON 数组 |
| `--config FILE` | 使用模板默认配置 | 从指定文件读取新实例的设置，也可用来查找已安装实例 |
| `--dir DIR` | 由 `INSTALL_DIR` 或默认目录决定 | 直接选择安装目录。相对路径从执行脚本的当前目录解析 |

路径支持 `~/`，含空格时可用引号包裹。运行账户需能创建安装目录和数据目录。首次部署需使用尚未创建或为空的数据目录，部署时会按 Go 容器的 `65532:65532` 设置权限。计划列出的实际目录可在运行 `up` 前检查。

也可提前将编辑好的 `deploy.env` 放入目标安装目录，再用 `--dir` 选择该目录。已有实例以安装目录中保存的 `deploy.env` 为准。重新运行同一部署命令即可应用这份文件中的网络设置。最初的配置文件仍可通过 `--config` 定位实例。

新建第二个实例时，为它指定独立的安装目录、数据目录、项目名和空闲端口。安装计划会显示配置解析后的宿主机数据目录，部署和状态会显示实际数据位置。安装目录有无关文件、数据目录已被其他实例使用、Docker 资源重名或端口已占用时，脚本会报出冲突。调整配置后重试，端口始终以 `WEB_PORT` 为准。实例初始化后，项目名和数据位置随实例身份固定。

若使用 SSH 隧道或同机 HTTPS 反向代理，先设 `WEB_BIND=127.0.0.1`。端口、反向代理和 WebDAV 配置见[远程访问与 HTTPS](#远程访问与-https)。

### 首次设置和日常管理

部署完成后打开部署输出中的 `/setup` 地址，用下列命令读取初始化令牌并创建管理员。自定义安装目录时，给管理命令传入同一个 `--config` 或 `--dir`。

```bash
bash scripts/deploy-docker.sh token
bash scripts/deploy-docker.sh status
bash scripts/deploy-docker.sh logs -f
bash scripts/deploy-docker.sh logs --tail 100
bash scripts/deploy-docker.sh stop
```

例如，用自定义配置查看日志时执行 `bash scripts/deploy-docker.sh logs --config ./deploy.env --tail 100`。停止后使用同一个实例的 `up` 重新启动。默认端口可用 `curl -fsS http://127.0.0.1:4180/api/console/v1/auth/registration-policy` 检查 Web 到 Go 的连接，`status` 会显示端口和数据路径。首次登录后上传一个小文件，按上述命令停止并重新启动同一实例，再确认可下载原文件。

使用固定标签安装时，先阅读目标版本说明，再从原源码目录运行下列命令。将 `vX.Y.Z` 换成目标正式标签，`--config` 使用首次部署的配置路径，默认实例可省略该参数。

```bash
git fetch --tags origin
git switch --detach vX.Y.Z
bash scripts/deploy-docker.sh up --config ./deploy.env
```

镜像构建成功后，脚本会停止本实例，备份 SQLite，再执行迁移并等待 Web 和 Go 就绪。迁移失败时按[迁移与回滚](migration-and-rollback.md)处理。完整备份包括安装目录和实际数据路径。使用单独的数据目录时须单独备份该目录。

已有 NeoCloud 源码部署继续使用原来的 Docker 数据卷。保留 `DATA_DIR` 空白或省略该键，部署及 `status` 会列出原卷名称和宿主机挂载路径，备份时需保留该卷。

## 网页运维

托管容器和原生整包在「系统更新」直接通过 Go 宿主升级，见[托管容器](#托管容器)和[原生整包](backend-archive.md#运行原生-go-与-web-整包)。以下宿主网关流程用于双镜像 Docker 正式版。源码构建使用[原部署脚本更新](#从源码部署)。

「服务运行状态」按当前连接提供维护快捷入口。托管容器和原生整包的系统所有者可以打开「系统更新」。双镜像版按网关能力打开维护页，公网 HTTP 连接只在网关支持申请时显示「申请升级」。

「服务运行状态」刷新时也会重新核对访问权限。权限读取或维护能力读取暂时失败时可以在原页重试。拥有系统管理查看权限的账号可打开「系统更新」，查看当前版本和实例支持的维护方式。

**双镜像 Docker 实例默认通过命令行维护。** v0.4.3 已提供 Linux amd64 和 arm64 的网页维护工具。先核对当前版本和目标版本，这两步可在实例运行时执行。

```bash
sudo /root/neocloud/install.sh status
sudo /root/neocloud/install.sh check-update
```

要启用网页运维，确认宿主机正在运行 systemd，Docker Compose 至少为 2.24.4，并为安装账户在 PATH 内安装可持续使用的 [Cosign](https://docs.sigstore.dev/cosign/system_config/installation/)。一键脚本临时下载的 Cosign 会在安装结束后清理。当前版本的发布附件须包含匹配架构的维护工具。自定义目录或安装账户使用原实例的路径和账户。

**启用会短暂停服。** 在维护窗口执行下面的命令。已有 HTTPS 反向代理的站点先按下段设置公开地址和可信代理。新实例也可以在安装时传入 `--enable-web-management`。

```bash
sudo /root/neocloud/install.sh enable-web-management
```

启用后，系统所有者从「系统更新」打开 `/maintenance`。若页面仍提示未接入，在站点地址对 `/maintenance` 执行 `curl -I`。HTTP 200 与 `X-NeoCloud-Maintenance: 1` 表示已连接网关。`X-NeoCloud-Maintenance-Connection: allowed` 表示连接符合批准和执行维护的条件。新版网关在公网 HTTP 上返回 `restricted` 和 `X-NeoCloud-Maintenance-Upgrade-Request: 1`，此时「系统更新」可打开升级申请页。旧网关可能只返回网关标记，从受信 HTTPS 或本机回环进入后由网关核对连接与权限。使用反向代理时，将这个路径也转发到宿主网关。业务停服期间，API、DAV 和 WOPI 返回 503 和重试提示。

在公网 HTTP 上选「申请升级到最新正式版」。宿主维护进程从 GitHub 官方发布页读取当前正式版的标签并固定升级前后的版本，申请保留两小时。同一实例有待批申请时，重复提交返回原凭条。系统所有者通过受信 HTTPS 或本机回环打开「待批准的升级」，核对版本并确认停服备份后批准。批准前没有部署任务。公网凭条在业务容器停服期间仍可查看版本和阶段，详细结果在受信维护页核对。暂时无法读取时，点击凭条页上的「重试读取」继续查看同一申请。先前已启用网页维护的实例可用[签名发布包更新宿主工具](#离线检查与升级)接入这项能力。

远程维护写操作走 HTTPS。已有 TLS 反向代理时，先让 `runtime.env` 的 `PUBLIC_ORIGIN` 等于外部 HTTPS Origin，再给启用命令加 `--trusted-proxy <代理直接连接网关的IP>`。代理应保留 Host 并覆盖 `X-Forwarded-Proto` 为 `https`。目前只通过公网 IP 和 HTTP 访问的站点，可在自己电脑上建立 [SSH 隧道](#ssh-隧道与局域网访问)，用浏览器通过回环地址登录，再打开同址的维护页。工作区不可用时，从宿主机读取 `.control/maintenance/recovery-token`，在同址维护页建立短期恢复会话。妥善保护这个恢复凭据。

- 「检查正式版（GitHub）」显示在线候选和发布说明。「检查本地包」重新验证宿主机已导入的包，并显示可升级的确切版本。导入在宿主机使用 `install.sh import-release --release-dir <目录>`。每个实例一次只运行一个维护任务，刷新维护页可以重新查看进度。
- 选中本地候选后用「从本地包升级到」提交。安装器在停服前检查目标及当前版本的镜像，必要时从已导入的签名包补齐。兼容回退与恢复也使用本地来源。
- `backups/full-<编号>/` 保存 SQLite、文件、传输暂存、应用配置与版本清单。创建恢复点会停服，并需要足够空间写入压缩档案。旧 CLI 生成的 SQLite 备份继续适用于人工流程。
- 兼容回退使用上一套程序及当前数据。恢复完整备份会重新启用当时的数据和应用配置。确认前核对备份时间和恢复点编号。恢复通过同一文件系统上的重命名切换数据目录。使用默认数据目录时，原数据保留在安装目录的 `.control/maintenance/restore-<任务编号>/original-data`。使用自定义数据目录时，原数据保留在该目录旁的 `.neocloud-restore-<任务编号>/original-data`。宿主网关配置、恢复凭据和任务记录仍在原处。
- CLI 的 `check-update`、`upgrade`、`backup`、`rollback` 和 `restore --backup-id <编号> --confirm-restore <编号>` 使用相同执行路径。systemd 用安装目录派生的维护标记命名 `<维护标记>-gateway.service` 和 `<维护标记>-maintenance.service`。Compose 容器名使用 `--name`。任务失败的详细阶段可在维护服务的宿主日志中查看。

## 远程访问与 HTTPS

网页、API、WebDAV 和 WOPI 通过同一个公开入口访问。采用服务器本机回环监听时，对外连接由 SSH 隧道或同机 HTTPS 代理接收。Go 的管理端口 `9090` 保持在本机或应用的私有网络内。

### SSH 隧道与局域网访问

服务器上的应用监听 `127.0.0.1:4180` 时，在自己的电脑运行以下命令。将服务器用户名和地址换成实际值。最后一个 `4180` 是服务器实际 Web 端口，原生整包默认填 `8080`，独立 Node Web Host 默认填 `4173`。第一个 `4180` 是本机访问端口，已占用时可改成 `44180`，浏览器也使用改后的本机端口。

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:4180:127.0.0.1:4180 user@server.example.com
```

保持 SSH 会话运行，打开 `http://127.0.0.1:4180/setup`，已有管理员则打开 `/login`。应用需要允许本实例的 HTTP Cookie 模式。这个方法只需服务器开放 SSH 端口。

受信局域网若要直接访问，将 Docker 安装的 `--bind` 或实例配置的 `WEB_BIND` 设置为服务器的局域网 IP，也可在需要多个网卡时使用 `0.0.0.0`。允许来自局域网的 TCP Web 端口，云服务安全组也需按实际客户端网段配置。浏览器使用实际服务器地址，例如 `http://192.168.1.20:4180/setup`。明文 HTTP 用于受信网络或 SSH 隧道，公网访问使用 HTTPS。

### 在同机启用 HTTPS 反向代理

选择一个指向服务器的域名，例如 `drive.example.com`。应用公开入口绑定服务器回环端口，本例为 `127.0.0.1:4180`。按运行方式设定以下参数。

| 方式 | 应用监听和外部入口配置 |
| --- | --- |
| Release 首次安装 | 使用 `--bind 127.0.0.1 --port 4180 --public-url https://drive.example.com` |
| 已有 Release 或源码 Docker | Release 修改实例的 `runtime.env` 后执行 `install.sh restart`。源码 Docker 修改实例的 `deploy.env` 后运行原 `deploy-docker.sh up`。设 `WEB_BIND=127.0.0.1`、`WEB_PORT=4180`、`PUBLIC_ORIGIN=https://drive.example.com`、`ALLOW_INSECURE_HTTP=false` |
| 独立 Node Web Host | 设 `HOSTNAME=127.0.0.1`、`PORT=4180`、`NEOCLOUD_PUBLIC_ORIGIN=https://drive.example.com`。Go 侧使用同值的 `files.connections.publicOrigin` 并设 `iam.local.allowInsecureHTTP: false`，同时移除首次启动示例设置的 `NEOCLOUD_APP_IAM__LOCAL__ALLOWINSECUREHTTP` 覆盖 |
| [原生 Go 与 Web 整包](backend-archive.md#运行原生-go-与-web-整包) | 首次启动可选择 `--web-addr 127.0.0.1:4180`。已初始化的实例沿用实际 Web 端口，例如默认的 `8080`，并修改下例 Nginx 的 `proxy_pass`。Go 配置 `files.connections.publicOrigin: https://drive.example.com`、`iam.local.allowInsecureHTTP: false`，将同机代理直连地址 `127.0.0.1/32` 加入 `http.trustedProxyCIDRs` |

如果启用了 Docker 网页运维，代理仍转发原 Web 端口，并按[网页运维](#网页运维)指定直连网关的受信代理地址。切换 Cookie 策略后从新的公开地址重新登录。

下面以 Ubuntu 24.04 和 Nginx 为例。先让 DNS 指向服务器，开放用于证书验证和跳转的 TCP 80 及用于访问的 TCP 443。如果使用云安全组，同步允许这些端口。

```bash
sudo apt-get update
sudo apt-get install -y nginx certbot python3-certbot-nginx
sudo systemctl enable --now nginx
```

使用 `sudoedit /etc/nginx/conf.d/neocloud.conf` 写入以下配置，并将域名、端口改为实际值。

```nginx
server {
    listen 80;
    server_name drive.example.com;

    client_max_body_size 512m;
    client_body_timeout 300s;

    location / {
        proxy_pass http://127.0.0.1:4180;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header Forwarded "";
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Host $http_host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Port $server_port;
        proxy_request_buffering off;
        proxy_buffering off;
        proxy_send_timeout 300s;
        proxy_read_timeout 300s;
    }
}
```

确认 Nginx 配置有效后加载，然后由 Certbot 为域名申请证书并启用 HTTPS 跳转。已有证书的实例可以照本机 Nginx 证书管理方式绑定证书并启用 443。[Certbot 的 Nginx 安装说明](https://certbot.eff.org/instructions?ws=nginx&os=ubuntunoble) · [Nginx 代理参数](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)

```bash
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d drive.example.com --redirect
sudo certbot renew --dry-run
curl --fail --silent --show-error --output /dev/null https://drive.example.com/login
```

在浏览器访问 `https://drive.example.com/setup` 或 `/login`。证书或 DNS 更新后，用实际域名验证页面和登录。应用使用根地址，代理将所有路径及原始 Host 交给同一个入口。

### WebDAV 验收与排障

在网页「连接」页创建 WebDAV 专用凭据，并使用凭据弹窗显示的 URL 和用户名。以下是只读取目录属性的检查，curl 会交互提示保存的 WebDAV 密码。替换示例用户名和 URL，期望返回 `207 Multi-Status`。

```bash
curl --fail --show-error --include --user 'WebDAV连接用户名' \
  --request PROPFIND --header 'Depth: 0' 'https://drive.example.com/dav/'
```

上传出现 `413` 时，核对 Nginx 的 `client_max_body_size`、其他网关的请求限制和应用本身的 WebDAV PUT 上限 512 MiB。大文件传输使用 HTTP/1.1 上游且关闭代理请求缓冲。代理的读写超时按实际链路预算调整，应用仍执行自己的超时和大小限制。复制或移动失败时，检查客户端的 `Destination` 是否指向同一个公开 Origin，以及代理是否保留 Host、请求方法和 WebDAV 请求头。[WebDAV 连接与挂载](file-management.md#webdav-连接与挂载)

## 构建与进程

从源码构建的本机包包含 Go 服务和 Node Web Host。适合需要部署指定提交的 Windows 或 Linux 用户。两端由同一份源码构建，浏览器从 Web Host 的 `4173` 端口访问网页与 API。

### 安装构建工具

- Windows amd64 安装 Git for Windows、Go 1.26.11 或更新版的 Windows x86-64 MSI，以及 Node.js 24 的 Windows x64 MSI。使用安装器的默认 PATH 选项，安装后打开新的 PowerShell 窗口。Node 安装器同时提供 npm。[Git 安装说明](https://git-scm.com/install/) · [Go 下载](https://go.dev/dl/) · [Node.js 24 安装包](https://nodejs.org/dist/latest-v24.x/)
- Ubuntu 安装 Git 和解包工具。用 `uname -m` 确认架构，`x86_64` 选择 Go 的 `linux-amd64` 和 Node 的 `linux-x64`，`aarch64` 选择两者的 `linux-arm64`。核对下载页的 SHA-256，将 Go 解压到独立工具目录并把 `go/bin` 加入 `PATH`，将 Node 24 的 `.tar.xz` 解压后把其中的 `bin` 加入 `PATH`。[Go 安装步骤](https://go.dev/doc/install/) · [Go 下载](https://go.dev/dl/) · [Node.js 24 安装包](https://nodejs.org/dist/latest-v24.x/)

```bash
sudo apt-get update
sudo apt-get install -y git ca-certificates curl tar gzip xz-utils openssl
# 下载并校验对应架构的 Go .tar.gz 与 Node 24 .tar.xz 后，
# 在下载目录内分别创建全新的 Go 和 Node 工具目录。
tool_dir=$(mktemp -d "$HOME/neocloud-tools.XXXXXXXX")
mkdir "$tool_dir/go" "$tool_dir/node"
tar -xzf /path/to/go1.26.11.linux-amd64.tar.gz -C "$tool_dir/go" --strip-components=1
tar -xJf /path/to/node-v24.x.y-linux-x64.tar.xz -C "$tool_dir/node" --strip-components=1
export PATH="$tool_dir/go/bin:$tool_dir/node/bin:$PATH"
```

将上述两个归档路径替换为实际下载的文件。运行 Web Host 的账号也需要能找到 Node 24。需要持续使用时，将对应的 `bin` 路径写入该账号的 shell 配置或进程管理配置。

在 Windows PowerShell 或 Linux Bash 中核对版本后从 `main` 构建。如果 PowerShell 执行策略拦截 `npm.ps1`，用 `npm.cmd --version` 检查。脚本通过 npx 调用固定的 pnpm 10.22.0，按锁文件安装依赖并生成契约。首次构建需要访问 Go 模块源和 npm registry。

```text
git --version
go version
node --version
npm --version
git clone --branch main https://github.com/reina0721/neocloud.git
```

克隆成功后进入新建的源码目录，开始构建。

```text
cd neocloud
node scripts/build.mjs
```

| 构建选项 | 默认值与用途 |
| --- | --- |
| `--go-executable PATH` | 默认从 `PATH` 查找 `go`。有多个工具链时可填写绝对路径。 |
| `--no-web-cache` | 默认复用 Next 本机包的编译缓存。加此选项使用独立的无缓存构建目录。 |

### 解包、迁移并启动

以下命令用于全新实例。选一个未使用的运行目录，两个终端都在其中解包得到的 `neocloud` 目录运行。已有实例继续使用原 `config.yaml`、工作目录和数据。默认配置可以用 `config init` 生成，初始化只需要执行一次。

**Windows PowerShell，终端一**

```powershell
$archive = (Resolve-Path 'dist/native/windows-amd64/neocloud-windows-amd64.zip').Path
$target = Join-Path $HOME 'neocloud-source-run'
New-Item -ItemType Directory -Path $target -ErrorAction Stop | Out-Null
Expand-Archive -LiteralPath $archive -DestinationPath $target -ErrorAction Stop
Set-Location (Join-Path $target 'neocloud')
.\neocloud.exe config init
if ($LASTEXITCODE -ne 0) { throw '配置初始化失败' }
New-Item -ItemType Directory -Path .data -ErrorAction Stop | Out-Null
$tokenBytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($tokenBytes) } finally { $rng.Dispose() }
$env:NEOCLOUD_APP_IAM__LOCAL__SETUPTOKEN = [Convert]::ToBase64String($tokenBytes)
$env:NEOCLOUD_APP_IAM__LOCAL__ALLOWINSECUREHTTP = 'true'
.\neocloud.exe db migrate up
if ($LASTEXITCODE -ne 0) { throw '数据库迁移失败' }
Write-Host "首次设置令牌：$env:NEOCLOUD_APP_IAM__LOCAL__SETUPTOKEN"
.\neocloud.exe
```

**Windows PowerShell，终端二**

```powershell
Set-Location (Join-Path $HOME 'neocloud-source-run/neocloud')
$env:NEOCLOUD_BACKEND_URL = 'http://127.0.0.1:8080'
$env:HOSTNAME = '127.0.0.1'
$env:PORT = '4173'
node start-web.mjs
```

**Linux Bash，终端一**

```bash
set -e
umask 077
case $(uname -m) in
  x86_64) arch=amd64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) printf '此示例支持 Linux amd64 或 arm64\n' >&2; exit 1 ;;
esac
target="$HOME/neocloud-source-run"
mkdir "$target"
tar -xzf "dist/native/linux-$arch/neocloud-linux-$arch.tar.gz" -C "$target"
cd "$target/neocloud"
./neocloud config init
mkdir -m 700 .data
setup_token=$(openssl rand -hex 32)
export NEOCLOUD_APP_IAM__LOCAL__SETUPTOKEN="$setup_token"
export NEOCLOUD_APP_IAM__LOCAL__ALLOWINSECUREHTTP=true
./neocloud db migrate up
printf '首次设置令牌：%s\n' "$setup_token"
./neocloud
```

**Linux Bash，终端二**

```bash
cd "$HOME/neocloud-source-run/neocloud"
NEOCLOUD_BACKEND_URL=http://127.0.0.1:8080 HOSTNAME=127.0.0.1 PORT=4173 node start-web.mjs
```

运行包内的 `start-web.mjs`。它在 Windows 还负责恢复 Next 所需的依赖目录链接，因此应完整保留 `web/` 和 `.standalone-links.json`。实例目录需由当前运行账号控制。令牌只需在首次创建管理员时提供，应当作密码保管。若在完成设置前停止 Go，重启时在该进程环境中重新提供令牌。长期使用回环 HTTP 时，在 `config.yaml` 持久设置 `iam.local.allowInsecureHTTP: true`，或在每次启动 Go 的进程环境中设置上例的变量。

用 `curl -fsS http://127.0.0.1:9090/readyz` 检查 Go，再通过 `curl -fsS http://127.0.0.1:4173/api/console/v1/auth/registration-policy` 检查 Web 到 Go 的代理。PowerShell 可用 `curl.exe` 运行相同检查。打开 `http://127.0.0.1:4173/setup`，用令牌创建管理员。登录后上传一个小文件，重启两端，再登录确认可以下载原文件。远程访问时只转发 Web 端口。[远程访问与 HTTPS](#远程访问与-https)

### 运行参数

| 参数 | 默认值与用途 |
| --- | --- |
| `http.addr` / `NEOCLOUD_APP_HTTP__ADDR` | Go 业务端监听 `127.0.0.1:8080`。修改时同步调整 Web 的 `NEOCLOUD_BACKEND_URL`。 |
| `management.addr` / `NEOCLOUD_APP_MANAGEMENT__ADDR` | Go 运维监听 `127.0.0.1:9090`，用于 `/readyz`、`/build` 等本机检查。 |
| `NEOCLOUD_APP_IAM__LOCAL__SETUPTOKEN` | 默认空。新库首次设置令牌，传给 Go 进程。 |
| `iam.local.allowInsecureHTTP` / `NEOCLOUD_APP_IAM__LOCAL__ALLOWINSECUREHTTP` | 默认 `false`，使用 HTTPS Cookie。上例在 Go 进程显式设为 `true` 以允许回环 HTTP，HTTPS 部署设回 `false`。 |
| `HOSTNAME` / `PORT` | 包内 Web 启动器默认 `127.0.0.1` 和 `4173`。填写监听地址和整数端口。 |
| `NEOCLOUD_BACKEND_URL` | 默认 `http://127.0.0.1:8080`，作为 Web 服务端的 Go 上游。填 HTTP(S) Origin，省略路径、凭据、查询和片段。 |
| `NEOCLOUD_PUBLIC_ORIGIN` | 默认空。配置 HTTPS 反代时填写公开 Origin，并让 Go 的 `files.connections.publicOrigin` 使用同一值。 |

`NEOCLOUD_APP_` 环境变量覆盖 `config.yaml`。修改启动参数后重启对应进程。开发入口的 `WEB_PORT` 和构建期的 `NEXT_PUBLIC_NEOCLOUD_*` 各有自己的用途，独立 Web Host 的监听端口通过 `PORT` 设置。[应用配置](../configuration/README.md)

### 停止、备份和更新

先在 Web 终端按 `Ctrl+C`，再停止 Go。两端的前台输出可用于排障。以默认本地存储为例，停服后将 `config.yaml` 和整个 `.data/` 复制到实例目录之外的专用备份目录。SQLite 位于 `.data/app.db`，用户文件位于 `.data/storage/`，传输暂存位于 `.data/file-transfers/`。使用自定义路径时按实际配置备份。

更新时先单独构建目标版本并审阅变更，停服备份后，在同一个实例路径部署目标版本的 Go 程序。先移开旧的 `web/`，再整体安装新版 `web/`、`start-web.mjs` 及 Windows 包内的 `.standalone-links.json`，保留配置和数据。用目标 Go 程序执行 `db migrate up` 及 `db migrate status`，再启动和复查读写。迁移失败时保留现场并检查迁移状态。只有旧程序与当前数据结构兼容时才切换程序版本，按恢复点还原数据前先确认将丢失哪些后续写入。[数据库迁移与回滚](migration-and-rollback.md)

维护者可以单独构建 Go 或 Next server 产物，或运行 `pnpm --dir frontend standalone:check` 检查 Web 的运行依赖与代理传输。`node scripts/dev.mjs` 提供本地热刷新和开发实例，其数据和进程由开发入口管理。[构建与容器](build-and-container.md) · [本地开发](../getting-started/local-development.md)

## 站点信息

在「系统配置 → 站点信息」填写名称、描述、浅色和深色标志、浏览器图标、使用条款和隐私政策链接。保存后当前页面立即更新，其他浏览器下次加载时读取新值。留空可恢复默认名称、图形或浏览器标题，也可隐藏相应链接。深色标志留空时沿用浅色标志。

站点信息的权限复查暂时失败时，可在当前页面重试。页面保留同一账号的草稿和预览，确认权限后再恢复可用操作。切换账号或失去读取权限时，页面会关闭原表单。

所有字段均对访客公开。图片和条款链接使用 HTTPS 或以单个斜杠开头的站内路径。浏览器直接请求图片，Go 服务不代理图像。

需要由公网域名生成分享、直链或文档回调时，先让 HTTPS 地址转发到同一实例，再把该站点登记为可发布地址。Docker 正式版在安装目录的 `runtime.env` 设置 `SITE_ORIGINS='["https://drive.example.com"]'` 后执行 `install.sh restart`。已安装的旧版若无此配置入口，先升级到支持它的正式版。Docker 源码部署在 `deploy.env` 设置相同的配置值后重新执行 `scripts/deploy-docker.sh up`。原生部署使用 `console.siteOrigins`。

后台「系统配置 → 站点信息 → 站点地址」可从许可的地址中设置一个主站和最多八个备选站点。许可列表最多 32 个根 Origin，公网地址使用 HTTPS，HTTP 仅接受回环地址。`SITE_ORIGINS` 管理可发布的站点，`ALLOWED_ORIGINS` 管理额外跨域访问。分享和直链在主站或备选站点访问时沿用该地址，其他访问来源生成主站链接。外部阅读器和 WOPI 回调始终使用主站地址。清空站点地址后沿用浏览器当前地址。反向代理需要在主站转发相应的网页、公开 API 和 `/wopi/` 路径。

## 数据库与调度

将已有本地数据迁入容器时，保持存储位置标识和访问路径稳定。系统会把本地存储的绝对路径与文件元数据绑定；直接把原目录挂到另一个路径，会触发内容迁移保护并拒绝启动。本地验收沿用原绝对路径作为容器挂载目标与工作目录，使用可读写该目录的非 root UID，数据库和文件保持原样。需要改变存储位置时，应先完成明确的内容迁移。

默认 SQLite，数据保存在 `.data/`。MySQL/PostgreSQL 通过 driver/DSN 指定并执行 `db migrate up`。三种方言都使用同一组模块迁移。升级前备份数据库，迁移失败或存在 dirty 记录时，按迁移工具流程恢复。

scheduler.enabled 默认 true；任务定义与下次运行时间保存在数据库，重启后重新加载。关闭调度器会保留任务并停止派发。任务由既有 execution 生命周期执行；每次执行重新检查账号状态与权限，执行权通过版本比较领取，避免重复派发。当前本地调度适用于单个后端实例；多实例上线前配置并验证既有协调能力。

API 请求默认禁止私网、loopback、链路本地及元数据地址，重定向和 DNS 解析逐次验证。确需访问内部 API 时，管理员在 console.relay.allowedOrigins 中按协议、主机、端口显式许可，不接受来自浏览器的任意放行规则。默认最长30秒、响应体2MiB、请求体1MiB；服务端不执行任意 JavaScript。带脚本/提取器的集合不能新建服务端任务。UA/自定义允许头可用；代理和 TLS 指纹当前不支持，UI 禁用且接口返回 unsupported。
