export const systemUpdateMessages = {
  'zh-CN': {
    translation: {
      systemUpdate: {
        title: '系统更新',
        description: '查看当前服务版本和此实例的更新方式。',
        version: '当前版本',
        versionUnavailable: '无法读取当前运行的服务版本。',
        operations: '实例维护',
        accessHint: '需要系统管理的查看权限才能读取版本与更新状态。',
        checkingAccess: '正在核对更新权限，已提交的任务继续运行。',
        accessCheckFailed: '暂时无法核对更新权限。已填写的版本保留，可以重试。',
        disabled: '实例维护操作已禁用',
        statusUnavailable: '维护状态读取失败，请重试。',
        status: {
          'gateway-unavailable': '当前网页入口未检测到更新执行器。',
          'connection-restricted':
            '已检测到更新执行器。请通过受信的 HTTPS 或本机回环地址打开维护页。',
          'connection-unverified': '网关未确认此连接的维护能力。请打开维护页查看可用操作。',
          'public-upgrade-request':
            '系统所有者需通过受信连接批准升级申请。备份、回退和恢复也需通过受信连接操作。',
          'owner-required': '升级和回退需要系统所有者权限。',
          'owner-verified': '已确认维护连接和系统所有者身份。请打开维护页查看可用操作。',
        },
        setup: {
          managedDocker:
            '已有双镜像 Docker 实例可由宿主管理者接管到单个托管容器。接管沿用原端口和数据，此后的应用升级在本页完成。',
          managedDockerGuide: '接管已有 Docker 实例',
          docker: '如需保留双镜像部署，可在宿主机的实例安装目录启用维护网关。操作会短暂停服。',
          dockerAccess: '通过受信 HTTPS 或本机回环地址打开维护页。',
          dockerGuide: '双镜像版维护网关说明',
          native:
            '如果使用原生 Go 与 Web 整包，请通过 neocloud-host 启动实例，然后在此页升级或回退。',
          nativeGuide: '原生整包启动说明',
        },
        open: '打开维护页',
        requestUpgrade: '申请升级',
        upgrade: '升级',
        rollback: '回退',
        restore: '恢复',
        native: {
          versions: 'Go {{go}} · Web {{web}}',
          cancel: '取消更新',
          dismiss: '返回',
          noRollback: '当前没有可用的兼容整包回退版本。',
          noUpdate: '未找到较新的兼容正式版',
          committedEnded: '版本已登记，任务已结束',
          checkCurrentVersion: '请核对上方当前运行的 Go 和 Web 版本。',
          checkLocalStatus: '可查看本机更新状态了解错误详情。',
          targetTag: '发布标签（选填）',
          targetHint: '留空时自动查找兼容正式版。指定演示包时，填写发布提供的版本标签。',
          openReleases: '查看发布与演示包',
          targetInvalid: '请使用 vX.Y.Z 格式的发布标签。',
          preview: {
            check: '查询此版本的整包',
            loading: '正在查询该版本的公开附件…',
            stable: '正式版',
            prerelease: '预发布版',
            available: '公开附件已齐全。开始升级后，宿主会验签并核对当前版本能否升级。',
            missing: '当前平台缺少以下可用附件',
            errors: {
              unavailable: '暂时无法查询该版本，请重试。',
              'rate-limited': 'GitHub 暂时限制查询次数，请稍后重试。',
              'no-release': 'GitHub 尚未公开此版本，请核对标签。',
              timeout: '查询该版本超时，请重试。',
              unauthenticated: '登录已失效，请重新登录后查询。',
              forbidden: '此查询需要系统所有者权限。',
              validation: '请使用 vX.Y.Z 格式的发布标签。',
              'unsupported-platform': '当前平台没有受支持的托管整包。',
            },
          },
          statusStale: '暂时无法读取最新进度。当前显示上次确认的状态，页面会自动重试。',
          failureStages: {
            preparing: '准备目标版本时失败',
            migrating: '备份或迁移阶段失败',
            handoff: '交接服务时失败',
          },
          submitFailed: '请求未确认。页面正在重新读取当前任务。',
          submissionReadback: {
            matchingJob: '已读取到与请求参数相符的任务，提交回执仍未确认。请查看当前进度。',
            otherJob: '已读取到另一项任务，本次请求仍未确认。请查看当前进度。',
            originalJob: '已读取到原任务的最新状态。请查看当前进度和结果。',
            unchanged: '已读取最新状态，仍未确认本次请求。核对后可再次确认。',
          },
          confirm: {
            apply: '下载并验签兼容整包，再一起切换 Go 和 Web。交接期间部分请求可能短暂等待。',
            rollback: '将 Go 和 Web 一起切换到上一兼容版本，保留文件和已提交的数据。',
            cancel: '请求取消尚未进入交接阶段的更新任务。',
          },
          phases: {
            preparing: '正在下载和验证整包',
            migrating: '正在备份并执行兼容迁移',
            handoff: '正在交接服务',
            committed: '新版已登记，正在确认服务',
            succeeded: '更新任务已完成',
            canceled: '任务已取消',
            failed: '任务失败，可查看本机更新状态',
            interrupted: '任务中断，可重试',
          },
        },
        release: {
          title: 'GitHub 正式版',
          check: '检查 GitHub 正式版',
          open: '在 GitHub 查看发布页',
          loading: '正在查询 GitHub 正式版…',
          latest: '最新正式版 {{version}}',
          notes: '发布说明',
          noNotes: '此版本没有发布说明。',
          assets: '下载附件',
          noAssets: '此版本没有可列出的发布附件。',
          windowsBackend: '仅 Go 后端，不含 Web Host',
          managedFull: '原生 Go 与 Web 整包',
          errors: {
            unavailable: '暂时无法查询 GitHub 正式版，请重试。',
            'rate-limited': 'GitHub 查询次数暂时受限，请稍后重试。',
            'no-release': 'GitHub 未返回已发布的正式版。',
            timeout: 'GitHub 正式版查询超时，请重试。',
            unauthenticated: '登录已失效，请重新登录后再查询。',
            forbidden: '当前账号没有查询正式版所需的系统管理查看权限。',
          },
        },
      },
    },
  },
  en: {
    translation: {
      systemUpdate: {
        title: 'System Update',
        description: 'View the running service version and update options for this instance.',
        version: 'Current version',
        versionUnavailable: 'Could not read the version of the running service.',
        operations: 'Instance maintenance',
        accessHint:
          'View access to system management is required to read the version and update status.',
        checkingAccess: 'Checking update permissions. Submitted jobs continue to run.',
        accessCheckFailed:
          'Could not check update permissions. The version you entered is kept. Try again.',
        disabled: 'Instance maintenance actions are disabled',
        statusUnavailable: 'Could not read maintenance status. Try again.',
        status: {
          'gateway-unavailable': 'No update runner was detected at this web address.',
          'connection-restricted':
            'An update runner was detected. Open the maintenance page through trusted HTTPS or a local loopback address.',
          'connection-unverified':
            'The gateway has not confirmed maintenance access for this connection. Open the maintenance page to check available actions.',
          'public-upgrade-request':
            'The system owner must approve upgrade requests over a trusted connection. Backups, rollbacks, and restores also require a trusted connection.',
          'owner-required': 'Upgrading and rolling back require system owner permissions.',
          'owner-verified':
            'The maintenance connection and system owner have been verified. Open the maintenance page to see available actions.',
        },
        setup: {
          managedDocker:
            'A host administrator can adopt an existing paired-image Docker instance into one managed container. Adoption keeps the port and data. Later app updates happen on this page.',
          managedDockerGuide: 'Adopt an existing Docker instance',
          docker:
            'To keep the paired-image deployment, enable the maintenance gateway from the instance directory on the host. The service briefly stops.',
          dockerAccess:
            'Open the maintenance page through trusted HTTPS or a local loopback address.',
          dockerGuide: 'Paired-image maintenance gateway guide',
          native:
            'If you installed the native Go and Web release, start the instance with neocloud-host to upgrade or roll back here.',
          nativeGuide: 'Native release startup guide',
        },
        open: 'Open maintenance page',
        requestUpgrade: 'Request upgrade',
        upgrade: 'Upgrade',
        rollback: 'Roll back',
        restore: 'Restore',
        native: {
          versions: 'Go {{go}} · Web {{web}}',
          cancel: 'Cancel update',
          dismiss: 'Go back',
          noRollback: 'No compatible complete release is available for rollback.',
          noUpdate: 'No newer compatible stable release found',
          committedEnded: 'Version recorded, task ended',
          checkCurrentVersion: 'Check the current Go and Web versions above.',
          checkLocalStatus: 'Check the local update status for details.',
          targetTag: 'Release tag (optional)',
          targetHint:
            'Leave blank to find a compatible stable release automatically. For a demo package, enter its release tag.',
          openReleases: 'View releases and demo packages',
          targetInvalid: 'Enter a release tag in the vX.Y.Z format.',
          preview: {
            check: 'Check package for this release',
            loading: 'Looking up public release assets…',
            stable: 'Stable release',
            prerelease: 'Prerelease',
            available:
              'All required assets are public. The host verifies the signature and upgrade compatibility when the update starts.',
            missing: 'These required assets are unavailable for this platform',
            errors: {
              unavailable: 'Could not look up this release. Try again.',
              'rate-limited': 'GitHub is rate-limiting lookups. Try again later.',
              'no-release': 'This release is not public on GitHub yet. Check the tag.',
              timeout: 'The release lookup timed out. Try again.',
              unauthenticated: 'Your session has expired. Sign in to check the release.',
              forbidden: 'Checking this release requires system owner permissions.',
              validation: 'Enter a release tag in the vX.Y.Z format.',
              'unsupported-platform': 'No managed package is supported for this platform.',
            },
          },
          statusStale:
            'The latest progress is temporarily unavailable. The last confirmed status is shown while this page retries.',
          failureStages: {
            preparing: 'Failed while preparing the target version',
            migrating: 'Failed during backup or migration',
            handoff: 'Failed while switching services',
          },
          submitFailed: 'The request is unconfirmed. The page is checking the current task.',
          submissionReadback: {
            matchingJob:
              'A task matches the request parameters. The submission is still unconfirmed. Check its current progress.',
            otherJob:
              'Another task is visible. Your submission is still unconfirmed. Check the current progress.',
            originalJob:
              'The original task has a new status. Check its current progress and result.',
            unchanged:
              'The latest status could not confirm this request. Review it before confirming again.',
          },
          confirm: {
            apply:
              'Download and verify a compatible release, then switch Go and Web together. Some requests may wait briefly during handoff.',
            rollback:
              'Switch Go and Web to the previous compatible release, keeping files and committed data.',
            cancel: 'Request cancellation before handoff begins.',
          },
          phases: {
            preparing: 'Downloading and verifying the release',
            migrating: 'Creating a backup and applying compatible migrations',
            handoff: 'Switching services',
            committed: 'Version committed, confirming service',
            succeeded: 'Update task completed',
            canceled: 'Update canceled',
            failed: 'Update failed, check local status for details',
            interrupted: 'Update interrupted, retry available',
          },
        },
        release: {
          title: 'GitHub releases',
          check: 'Check GitHub releases',
          open: 'View release on GitHub',
          loading: 'Checking GitHub releases…',
          latest: 'Latest stable release {{version}}',
          notes: 'Release notes',
          noNotes: 'This release has no notes.',
          assets: 'Downloads',
          noAssets: 'This release has no available attachments to list.',
          windowsBackend: 'Go backend only, Web Host not included',
          managedFull: 'Native Go and Web release',
          errors: {
            unavailable: 'Could not check GitHub releases. Try again.',
            'rate-limited': 'GitHub has temporarily rate-limited release checks. Try again later.',
            'no-release': 'GitHub did not return a published stable release.',
            timeout: 'The GitHub release check timed out. Try again.',
            unauthenticated: 'Your session has expired. Sign in to check again.',
            forbidden: 'You need view access to system management to check releases.',
          },
        },
      },
    },
  },
} as const;
