'use client';
import { useEffect, useState, useRef } from 'react';
import { useFrontendTranslation, formatNumber } from '@neocloud/i18n';
import { Section } from '@neocloud/surface-foundation/layout';
import { Action } from '@neocloud/ui-adapter/action';
import { SearchBox } from '@neocloud/ui-adapter/search-box';
import { SelectField } from '@neocloud/ui-adapter/form-field';
import { ConfirmDialog } from '@neocloud/ui-adapter/overlays';
import { route, RouteLink } from '@neocloud/plugin-framework/plugin';
import {
  useIdentityPort,
  IdentityError,
  defaultUserQuery,
  type DirectoryUser,
} from '@neocloud/surface/identity/runtime';
import { useIdentityQuery } from '../../../src/identity/use-query';
import { IdentityQueryState, IdentityMutationError } from '../../../src/identity/query-state';

type MembershipConfirmation = Readonly<{
  roleId: string;
  actorId: string | null;
  user: DirectoryUser;
  add: boolean;
  review?: 'reconfirm' | 'already-current' | 'protected';
}>;

export function RoleMembers({ roleId, allowed }: Readonly<{ roleId: string; allowed: boolean }>) {
  const { t, locale } = useFrontendTranslation();
  const port = useIdentityPort();
  const actorId = port.currentUserId();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [candidatePage, setCandidatePage] = useState(1);
  const [candidateId, setCandidateId] = useState('');
  const [selection, setSelection] = useState<MembershipConfirmation | null>(null);
  const [failure, setFailure] = useState<IdentityError | null>(null);
  const [minimumVersions, setMinimumVersions] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );
  const [recovery, setRecovery] = useState<Readonly<{
    target: MembershipConfirmation;
    error: IdentityError | null;
  }> | null>(null);
  const [pending, setPending] = useState(false);
  const locked = useRef(false);
  const recoveryRequest = useRef<AbortController | null>(null);
  const confirmation =
    allowed && selection?.roleId === roleId && selection.actorId === actorId ? selection : null;
  const minimumVersion = confirmation ? (minimumVersions.get(confirmation.user.id) ?? 0) : 0;
  const stale = confirmation !== null && confirmation.user.version < minimumVersion;
  const currentRecovery = confirmation === recovery?.target ? recovery : null;
  const reloading = currentRecovery !== null && currentRecovery.error === null;
  const members = useIdentityQuery(`role.members:${roleId}:${page}`, (service) =>
    service.roleMembers(roleId, { ...defaultUserQuery, page, pageSize: 10 }),
  );
  const candidates = useIdentityQuery(
    `role.candidates:${roleId}:${search}:${candidatePage}:${allowed}`,
    async (service) =>
      allowed
        ? service.list({ ...defaultUserQuery, q: search, page: candidatePage, pageSize: 10 })
        : null,
  );

  useEffect(
    () => () => {
      recoveryRequest.current?.abort();
      recoveryRequest.current = null;
    },
    [roleId, actorId, port, allowed],
  );

  function canChange(user: DirectoryUser, add: boolean) {
    return (
      allowed &&
      user.id !== actorId &&
      user.roleIds.includes(roleId) !== add &&
      (add || user.roleIds.length > 1)
    );
  }

  const eligible = candidates.data?.items.filter((user) => canChange(user, true)) ?? [];

  function openConfirmation(user: DirectoryUser, add: boolean) {
    if (!canChange(user, add)) return;
    setFailure(null);
    setSelection({ roleId, actorId, user, add });
  }

  function closeConfirmation() {
    recoveryRequest.current?.abort();
    recoveryRequest.current = null;
    setRecovery(null);
    setSelection(null);
  }

  function requireVersion(id: string, version: number) {
    setMinimumVersions((prior) => new Map(prior).set(id, Math.max(prior.get(id) ?? 0, version)));
  }

  async function reloadConfirmation() {
    if (!confirmation || !stale || recoveryRequest.current) return;
    const controller = new AbortController();
    recoveryRequest.current = controller;
    setRecovery({ target: confirmation, error: null });
    try {
      const user = await port.read(confirmation.user.id, controller.signal);
      if (controller.signal.aborted || port.currentUserId() !== actorId) return;
      if (user.id !== confirmation.user.id || user.version < minimumVersion)
        throw new IdentityError('protocol');
      const review =
        user.roleIds.includes(roleId) === confirmation.add
          ? 'already-current'
          : canChange(user, confirmation.add)
            ? 'reconfirm'
            : 'protected';
      setSelection({ ...confirmation, user, review });
      setRecovery(null);
      setFailure(null);
      requireVersion(user.id, user.version);
      members.reload();
      candidates.reload();
    } catch (error) {
      if (!controller.signal.aborted && port.currentUserId() === actorId)
        setRecovery({
          target: confirmation,
          error: error instanceof IdentityError ? error : new IdentityError('unavailable'),
        });
    } finally {
      if (recoveryRequest.current === controller) recoveryRequest.current = null;
    }
  }

  async function commit() {
    if (
      !confirmation ||
      stale ||
      recoveryRequest.current ||
      locked.current ||
      port.currentUserId() !== actorId ||
      !canChange(confirmation.user, confirmation.add)
    )
      throw new IdentityError('unavailable');
    locked.current = true;
    setPending(true);
    setFailure(null);
    try {
      await port.changeRoleMember(
        roleId,
        confirmation.user.id,
        confirmation.user.version,
        confirmation.add,
      );
      closeConfirmation();
      setCandidateId('');
      members.reload();
      candidates.reload();
    } catch (error) {
      const issue = error instanceof IdentityError ? error : new IdentityError('unavailable');
      if (issue.reason === 'stale-version') {
        const { id, version } = confirmation.user;
        requireVersion(id, version + 1);
      }
      setFailure(issue);
      throw issue;
    } finally {
      locked.current = false;
      setPending(false);
    }
  }
  return (
    <Section title={t('roles.members')} description={t('roles.membersHint')}>
      <div className="grid gap-4 p-5">
        <IdentityMutationError error={failure} />
        {members.error || !members.data ? (
          <IdentityQueryState error={members.error} retry={members.reload} />
        ) : (
          <>
            <p className="text-sm text-ink-muted">
              {t('roles.memberCount', { value: formatNumber(locale, members.data.total) })}
            </p>
            <ul data-reveal-items className="divide-y divide-border">
              {members.data.items.map((user) => (
                <li
                  key={user.id}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <RouteLink target={route('users.detail', {}, { query: { id: user.id } })}>
                      {user.name}
                    </RouteLink>
                    <p className="break-words text-sm text-ink-muted">{user.email}</p>
                  </div>
                  {allowed ? (
                    <Action
                      variant="quiet"
                      disabled={pending || !canChange(user, false)}
                      onPress={() => openConfirmation(user, false)}
                    >
                      {t('roles.removeMember')}
                    </Action>
                  ) : null}
                </li>
              ))}
            </ul>
            {!members.data.items.length ? (
              <p className="text-ink-muted">{t('roles.noMembers')}</p>
            ) : null}
            <div className="flex flex-wrap gap-3">
              <Action
                variant="secondary"
                disabled={pending || page <= 1}
                onPress={() => setPage(page - 1)}
              >
                {t('management.previous')}
              </Action>
              <Action
                variant="secondary"
                disabled={pending || page * 10 >= members.data.total}
                onPress={() => setPage(page + 1)}
              >
                {t('management.next')}
              </Action>
            </div>
          </>
        )}
        {allowed ? (
          <div className="grid min-w-0 gap-3 border-t border-border pt-4">
            <SearchBox
              label={t('roles.findMember')}
              placeholder={t('roles.findMember')}
              value={search}
              onValueChange={(value) => {
                setSearch(value);
                setCandidatePage(1);
                setCandidateId('');
              }}
            />
            {candidates.error ? (
              <IdentityQueryState error={candidates.error} retry={candidates.reload} />
            ) : (
              <>
                <SelectField
                  label={t('roles.addMember')}
                  value={candidateId}
                  options={eligible.map((user) => ({
                    value: user.id,
                    label: `${user.name} · ${user.email}`,
                  }))}
                  onValueChange={setCandidateId}
                  disabled={pending || candidates.loading}
                />
                <div className="flex flex-wrap gap-3">
                  <Action
                    disabled={pending || !eligible.some((user) => user.id === candidateId)}
                    onPress={() => {
                      const user = eligible.find((user) => user.id === candidateId);
                      if (user) openConfirmation(user, true);
                    }}
                  >
                    {t('roles.addMember')}
                  </Action>
                  <Action
                    variant="quiet"
                    disabled={pending || candidatePage <= 1}
                    onPress={() => {
                      setCandidatePage(candidatePage - 1);
                      setCandidateId('');
                    }}
                  >
                    {t('management.previous')}
                  </Action>
                  <Action
                    variant="quiet"
                    disabled={
                      pending || !candidates.data || candidatePage * 10 >= candidates.data.total
                    }
                    onPress={() => {
                      setCandidatePage(candidatePage + 1);
                      setCandidateId('');
                    }}
                  >
                    {t('management.next')}
                  </Action>
                </div>
              </>
            )}
            <p className="text-sm text-ink-muted">{t('roles.memberProtection')}</p>
          </div>
        ) : (
          <p className="text-sm text-ink-muted">{t('roles.memberReadonly')}</p>
        )}
        <RouteLink target={route('users', {}, { query: { roleId } })}>
          {t('roles.allMembers')}
        </RouteLink>
      </div>
      <ConfirmDialog
        key={JSON.stringify([
          roleId,
          actorId,
          confirmation?.user.id,
          confirmation?.user.version,
          confirmation?.add,
        ])}
        triggerLabel=""
        title={t(confirmation?.add ? 'roles.addMember' : 'roles.removeMember')}
        description={confirmation?.user.name ?? ''}
        impact={
          <div className="grid gap-3">
            <p>{t('roles.memberImpact')}</p>
            {stale ? (
              <>
                <p>{t('roles.memberRefreshRequired')}</p>
                {currentRecovery?.error ? (
                  <p role="alert" className="text-danger">
                    {t('roles.memberReloadFailed', {
                      error: t(`identityProduct.errors.${currentRecovery.error.code}`),
                    })}
                  </p>
                ) : null}
                <div>
                  <Action
                    variant="secondary"
                    size="sm"
                    disabled={reloading}
                    loading={reloading}
                    onPress={() => void reloadConfirmation()}
                  >
                    {t('roles.memberReload')}
                  </Action>
                </div>
              </>
            ) : null}
            {!stale && confirmation?.review ? (
              <p role="status">{t(`roles.memberReview.${confirmation.review}`)}</p>
            ) : null}
          </div>
        }
        cancelLabel={t('roles.memberCancel')}
        confirmLabel={t('roles.memberApply')}
        failureMessage={t('roles.memberFailure')}
        confirmDisabled={
          !confirmation || stale || reloading || !canChange(confirmation.user, confirmation.add)
        }
        isOpen={confirmation !== null}
        onOpenChange={(open) => {
          if (!open) closeConfirmation();
        }}
        onConfirm={commit}
      />
    </Section>
  );
}
