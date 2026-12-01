'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { formatNumber, useFrontendTranslation } from '@neocloud/i18n';
import { CollectionPagination } from '@neocloud/surface-foundation/collection';
import { Section } from '@neocloud/surface-foundation/layout';
import { Action } from '@neocloud/ui-adapter/action';
import { useFeedback } from '@neocloud/ui-adapter/feedback-context';
import { PaginationControl } from '@neocloud/ui-adapter/navigation';
import { ConfirmDialog } from '@neocloud/ui-adapter/overlays';
import type { AdministrationPort, ManagedAccountSession } from '../../../src/administration/model';
import { RemoteRegion, useRemote } from '../../../src/administration/resource-state';
import { IdentityError } from '../../../src/identity/errors';
import { IdentityMutationError } from '../../../src/identity/query-state';

const pageSize = 20;

export function AccountSessionsSection({
  port,
  accountId,
  accountLabel,
  canRevoke,
  timestamp,
}: Readonly<{
  port: AdministrationPort;
  accountId: string;
  accountLabel: string;
  canRevoke: boolean;
  timestamp: (value: string) => ReactNode;
}>) {
  const { t, locale } = useFrontendTranslation();
  const { notify } = useFeedback();
  const [page, setPage] = useState(1);
  const [candidate, setCandidate] = useState<ManagedAccountSession>();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<IdentityError | null>(null);
  const result = useRemote(
    useCallback(
      (signal: AbortSignal) =>
        port.accountSessions.list(
          accountId,
          { offset: (page - 1) * pageSize, limit: pageSize, status: 'active' },
          signal,
        ),
      [accountId, page, port],
    ),
  );
  const totalPages = Math.max(1, Math.ceil((result.value?.total ?? 0) / pageSize));
  const canConfirm =
    canRevoke &&
    !pending &&
    !result.loading &&
    candidate !== undefined &&
    result.value?.items.some((session) => session.idHash === candidate.idHash);

  async function revoke() {
    if (!canConfirm || !candidate) throw new IdentityError('forbidden');
    setPending(true);
    setFailure(null);
    try {
      await port.accountSessions.revoke(accountId, [candidate.idHash]);
      notify({ title: t('users.sessions.revoked'), tone: 'success' });
      if (page > 1 && result.value?.items.length === 1) setPage(page - 1);
    } catch (error) {
      setFailure(error instanceof IdentityError ? error : new IdentityError('unavailable'));
    } finally {
      setCandidate(undefined);
      setPending(false);
      result.reload();
    }
  }

  return (
    <Section title={t('users.sessions.title')} density="compact" contentInset>
      <div className="space-y-2">
        <IdentityMutationError error={failure} />
        <RemoteRegion {...result}>
          {result.value?.items.length ? (
            <ul className="divide-y divide-border">
              {result.value.items.map((session) => (
                <li
                  key={session.idHash}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p>
                      {t('users.sessions.created')} {timestamp(session.createdAt)}
                    </p>
                    <p className="text-xs text-ink-muted">
                      {t('users.sessions.lastSeen')} {timestamp(session.lastSeenAt)}
                    </p>
                  </div>
                  {canRevoke ? (
                    <Action
                      size="sm"
                      variant="quiet"
                      disabled={pending || result.loading}
                      onPress={() => setCandidate(session)}
                    >
                      {t('users.sessions.revoke')}
                    </Action>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-muted">{t('users.sessions.empty')}</p>
          )}
          {page > totalPages ? (
            <Action size="sm" variant="quiet" disabled={pending} onPress={() => setPage(totalPages)}>
              {t('users.previous')}
            </Action>
          ) : totalPages > 1 ? (
            <CollectionPagination
              summary={t('users.page', {
                page: formatNumber(locale, page),
                pages: formatNumber(locale, totalPages),
              })}
              pager={
                <PaginationControl
                  label={t('users.sessions.title')}
                  page={page}
                  totalPages={totalPages}
                  previousLabel={t('users.previous')}
                  nextLabel={t('users.next')}
                  getPageLabel={(value) => formatNumber(locale, value)}
                  onPageChange={setPage}
                  disabled={pending}
                />
              }
            />
          ) : null}
        </RemoteRegion>
        {candidate ? (
          <ConfirmDialog
            isOpen
            tone="danger"
            triggerLabel={t('users.sessions.revoke')}
            title={t('users.sessions.revoke')}
            description={t('users.sessions.revokeDescription')}
            impact={
              <>
                {accountLabel} · {timestamp(candidate.createdAt)}
              </>
            }
            cancelLabel={t('users.batchCancel')}
            confirmLabel={t('users.sessions.revoke')}
            failureMessage={t('users.failure')}
            confirmDisabled={!canConfirm}
            onOpenChange={(open) => {
              if (!open) setCandidate(undefined);
            }}
            onConfirm={revoke}
          />
        ) : null}
      </div>
    </Section>
  );
}
