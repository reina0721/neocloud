'use client';
import { useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Page, PageHeader } from '@neocloud/surface-foundation/layout';
import { route, RouteLink } from '@neocloud/plugin-framework/plugin';
import { IdentityError, useIdentityPort } from '@neocloud/surface/identity/runtime';
import { IdentityMutationError } from '../../../src/identity/query-state';
import { InboxPage } from '../src/inbox-page';
import { inboxQuerySchema } from '../src/query';

export default function NotificationsRoute() {
  const params = useSearchParams();
  const { t } = useFrontendTranslation();
  const port = useIdentityPort();
  const accountId = useSyncExternalStore(
    (listener) => port.subscribe(listener),
    () => port.currentUserId(),
    () => port.currentUserId(),
  );
  const query = inboxQuerySchema.safeParse({
    q: params.get('q') ?? '',
    category: params.get('category') ?? 'all',
    read: params.get('read') ?? 'all',
    page: params.has('page') ? Number(params.get('page')) : 1,
  });
  if (!query.success)
    return (
      <Page>
        <PageHeader title={t('notifications.nav')} description={t('notifications.description')} />
        <IdentityMutationError error={new IdentityError('validation')} />
        <RouteLink target={route('notifications')}>{t('identityProduct.clear')}</RouteLink>
      </Page>
    );
  return <InboxPage key={accountId ?? ''} query={query.data} queryKey={params.toString()} />;
}
