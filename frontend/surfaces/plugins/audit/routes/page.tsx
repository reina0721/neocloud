'use client';
import { useSearchParams } from 'next/navigation';
import { defaultAuditQuery } from '@neocloud/surface/identity/runtime';
import { NavigationIcon } from '@neocloud/surface/icon-presentation';
import { route, usePluginNavigation } from '@neocloud/plugin-framework/plugin';
import { StateSurface } from '@neocloud/ui-adapter/state-surface';
import { Page, PageHeader } from '@neocloud/surface-foundation/layout';
import { useFrontendTranslation } from '@neocloud/i18n';
import { auditQuerySchema } from '../../../src/identity/model';
import { AuditPage } from '../src/audit-page';

export default function AuditRoute() {
  const params = useSearchParams();
  const { t } = useFrontendTranslation();
  const navigation = usePluginNavigation();
  const parsed = auditQuerySchema.safeParse({
    q: params.get('q') ?? '',
    actor: params.get('actor') ?? '',
    object: params.get('object') ?? '',
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    operation: params.get('operation') ?? 'all',
    result: params.get('result') ?? 'all',
    page: params.has('page') ? Number(params.get('page')) : defaultAuditQuery.page,
    pageSize: params.has('pageSize') ? Number(params.get('pageSize')) : defaultAuditQuery.pageSize,
  });
  return parsed.success ? (
    <AuditPage query={parsed.data} queryScope={params.toString()} />
  ) : (
    <Page density="compact">
      <PageHeader density="compact" title={t('audit.nav')} description={t('audit.description')} />
      <StateSurface
        state="error"
        icon={<NavigationIcon iconId="identity" />}
        title={t('identityProduct.errors.validation')}
        description={t('audit.invalidQueryDescription')}
        actionLabel={t('audit.resetFilters')}
        onAction={() => navigation.navigate(route('audit'))}
      />
    </Page>
  );
}
