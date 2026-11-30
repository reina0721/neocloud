'use client';

import { useCallback } from 'react';
import { FrontendMessages, useFrontendTranslation } from '@neocloud/i18n';
import { Page, PageHeader, Section } from '@neocloud/surface-foundation/layout';
import { Action } from '@neocloud/ui-adapter/action';
import { StateSurface } from '@neocloud/ui-adapter/state-surface';
import { StatusPill } from '@neocloud/ui-adapter/status-pill';
import { useRequiredAdministration } from '../../../src/administration/context';
import { canOpenMaintenance } from '../../../src/administration/runtime-model';
import { useProductAccess } from '../../../src/identity/use-access';
import { NavigationIcon } from '../../../src/navigation-icon-presentation';
import { GitHubReleaseSection } from './github-release-section';
import { NativeUpdateControls } from './native-update-controls';
import { systemUpdateMessages } from './system-update-messages';
import { useCatalogRequest } from './use-catalog-request';

function UpdateSetupGuide() {
  const { t } = useFrontendTranslation();
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <p>{t('systemUpdate.setup.managedDocker')}</p>
        <a
          className="font-medium text-brand underline"
          href="https://github.com/reina0721/neocloud/blob/main/docs/operations/neocloud-deployment.md#接管已有双镜像实例"
          target="_blank"
          rel="noreferrer"
        >
          {t('systemUpdate.setup.managedDockerGuide')}
        </a>
      </div>
      <div className="space-y-1">
        <p>{t('systemUpdate.setup.docker')}</p>
        <code className="break-all">./install.sh enable-web-management</code>
        <p>{t('systemUpdate.setup.dockerAccess')}</p>
        <a
          className="font-medium text-brand underline"
          href="https://github.com/reina0721/neocloud/blob/main/docs/operations/neocloud-deployment.md#网页运维"
          target="_blank"
          rel="noreferrer"
        >
          {t('systemUpdate.setup.dockerGuide')}
        </a>
      </div>
      <div className="space-y-1">
        <p>{t('systemUpdate.setup.native')}</p>
        <a
          className="font-medium text-brand underline"
          href="https://github.com/reina0721/neocloud/blob/main/docs/operations/backend-archive.md#运行原生-go-与-web-整包"
          target="_blank"
          rel="noreferrer"
        >
          {t('systemUpdate.setup.nativeGuide')}
        </a>
      </div>
    </div>
  );
}

function UpdateDetails() {
  const { t } = useFrontendTranslation();
  const { runtime } = useRequiredAdministration();
  const readAccess = useCallback(
    async (signal: AbortSignal) => {
      const native = await runtime.nativeUpdate(signal);
      if (native.kind === 'available') return native;
      return {
        kind:
          native.kind === 'owner-required' ? native.kind : await runtime.maintenanceAccess(signal),
      };
    },
    [runtime],
  );
  const status = useCatalogRequest(readAccess);
  const access = status.result && 'value' in status.result ? status.result.value : null;
  const requestUpgrade = access?.kind === 'public-upgrade-request';
  const build = useCatalogRequest(runtime.build);
  if (access?.kind === 'available') {
    return <NativeUpdateControls initial={access.status} runtime={runtime} />;
  }
  return (
    <>
      <Section title={t('systemUpdate.version')} density="compact" contentInset>
        {!build.result ? (
          <p role="status">{t('administration.loading')}</p>
        ) : 'value' in build.result ? (
          <p className="break-all text-sm font-medium tabular-nums">{build.result.value.version}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <p role="status">{t('systemUpdate.versionUnavailable')}</p>
            <Action variant="quiet" size="sm" onPress={build.refresh}>
              {t('administration.retry')}
            </Action>
          </div>
        )}
      </Section>
      <Section title={t('systemUpdate.operations')} density="compact" contentInset>
        <div className="space-y-2 text-sm">
          {!access ? (
            <>
              <p role="status">
                {t(status.result ? 'systemUpdate.statusUnavailable' : 'administration.loading')}
              </p>
              {status.result ? (
                <Action variant="quiet" size="sm" onPress={status.refresh}>
                  {t('administration.retry')}
                </Action>
              ) : null}
            </>
          ) : requestUpgrade || canOpenMaintenance(access.kind) ? (
            <>
              <p>{t(`systemUpdate.status.${access.kind}`)}</p>
              <a className="inline-block font-medium text-brand underline" href="/maintenance">
                {t(requestUpgrade ? 'systemUpdate.requestUpgrade' : 'systemUpdate.open')}
              </a>
            </>
          ) : (
            <>
              <StatusPill tone="neutral">{t('systemUpdate.disabled')}</StatusPill>
              <p role="status" className="text-ink-muted">
                {t(`systemUpdate.status.${access.kind}`)}
              </p>
              {access.kind === 'gateway-unavailable' ? <UpdateSetupGuide /> : null}
              <div className="flex flex-wrap gap-2">
                {['upgrade', 'rollback', 'restore'].map((action) => (
                  <Action key={action} variant="secondary" size="sm" disabled>
                    {t(`systemUpdate.${action}`)}
                  </Action>
                ))}
              </div>
            </>
          )}
        </div>
      </Section>
      <GitHubReleaseSection load={runtime.latestRelease} />
    </>
  );
}

function UpdateContent() {
  const { t } = useFrontendTranslation();
  const access = useProductAccess();
  const title = t('systemUpdate.title');
  return (
    <Page>
      <PageHeader title={title} description={t('systemUpdate.description')} />
      {access.loading ? (
        <p role="status">{t('administration.loading')}</p>
      ) : access.data?.nativePermissions?.includes('management:read') ? (
        <UpdateDetails />
      ) : (
        <StateSurface
          compact
          state="warning"
          icon={<NavigationIcon iconId="settings" />}
          title={t(`identityProduct.errors.${access.error?.code ?? 'forbidden'}`)}
          description={t(
            access.error ? 'administration.failureDescription' : 'systemUpdate.accessHint',
          )}
          {...(access.error
            ? { actionLabel: t('administration.retry'), onAction: access.reload }
            : {})}
        />
      )}
    </Page>
  );
}

export function SystemUpdatePage() {
  const { t } = useFrontendTranslation();
  return (
    <FrontendMessages
      resources={systemUpdateMessages}
      fallback={<p role="status">{t('administration.loading')}</p>}
    >
      <UpdateContent />
    </FrontendMessages>
  );
}
