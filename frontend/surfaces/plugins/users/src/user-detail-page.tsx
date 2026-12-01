'use client';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { formatDate, formatTimeOfDay, useFrontendTranslation } from '@neocloud/i18n';
import { Page, PageHeader, Section } from '@neocloud/surface-foundation/layout';
import { DescriptionList } from '@neocloud/ui-adapter/description-list';
import { StatusPill } from '@neocloud/ui-adapter/status-pill';
import { CheckboxField } from '@neocloud/ui-adapter/form-field';
import { Action } from '@neocloud/ui-adapter/action';
import { IconAction } from '@neocloud/ui-adapter/icon-action';
import { OverlayTriggerAction } from '@neocloud/ui-adapter/overlay-trigger';
import { ConfirmDialog } from '@neocloud/ui-adapter/overlays';
import { useFeedback } from '@neocloud/ui-adapter/feedback-context';
import { route, RouteLink, usePluginNavigation } from '@neocloud/plugin-framework/plugin';
import { useRegisterDirtySource } from '@neocloud/plugin-framework/leave-confirm';
import { useWorkbenchPort } from '@neocloud/plugin-framework/workbench';
import { usePreferencesPort } from '@neocloud/plugin-framework/preferences';
import type { Preferences } from '@neocloud/surface/preferences-model';
import {
  useIdentityPort,
  IdentityError,
  type DirectoryUser,
  type DirectoryRole,
  type IdentityAccess,
} from '@neocloud/surface/identity/runtime';
import { readUserListContext } from './user-list-context';
import { useIdentityQuery } from '../../../src/identity/use-query';
import {
  IdentityQueryState,
  IdentityModeNotice,
  IdentityMutationError,
} from '../../../src/identity/query-state';
import { useAdministration } from '../../../src/administration/context';
import { AccountAdministrationActions } from './account-administration-actions';
import { AccountSessionsSection } from './account-sessions-section';

type AccessIntent = Readonly<{ user: DirectoryUser }> &
  (
    | Readonly<{ kind: 'roles'; roleIds: readonly string[]; roleNames: string }>
    | Readonly<{ kind: 'status'; status: DirectoryUser['status'] }>
  );

type AccessFailure = Readonly<{
  kind: AccessIntent['kind'];
  version: number;
  error: IdentityError;
}>;

function statusOutcomeUnknown(error: IdentityError) {
  return (
    error.code === 'network' ||
    error.code === 'timeout' ||
    error.code === 'protocol' ||
    error.code === 'unavailable' ||
    error.code === 'persistence'
  );
}

function UserAccessActions({
  user,
  roles,
  access,
  refreshing,
  adoptUser,
  denyDetail,
}: Readonly<{
  user: DirectoryUser;
  roles: readonly DirectoryRole[];
  access: IdentityAccess;
  refreshing: boolean;
  adoptUser: (user: DirectoryUser) => void;
  denyDetail: (error: IdentityError) => void;
}>) {
  const { t } = useFrontendTranslation();
  const port = useIdentityPort();
  const { notify } = useFeedback();
  const [draft, setDraft] = useState<Readonly<{
    roleIds: readonly string[];
    version: number;
  }> | null>(null);
  const [review, setReview] = useState<Readonly<{
    intent: AccessIntent;
    open: boolean;
    attempt: number;
    statusRechecked?: boolean;
  }> | null>(null);
  const [failure, setFailure] = useState<AccessFailure | null>(null);
  const [reloadFailure, setReloadFailure] = useState<IdentityError | null>(null);
  const [pending, setPending] = useState(false);
  const [reloading, setReloading] = useState(false);
  const reloadRequest = useRef<AbortController | null>(null);
  const busy = pending || refreshing || reloading;
  const roleLabel = (id: string) =>
    ['administrator', 'operator', 'viewer'].includes(id)
      ? t(`identityProduct.roleNames.${id}`)
      : (roles.find((role) => role.id === id)?.name ?? id);
  const selected = draft?.roleIds ?? user.roleIds;
  const dirty = draft !== null;
  const self = user.id === port.currentUserId();
  const canRoles =
    !self &&
    access.permissions.includes('users.roles') &&
    access.permissions.includes('roles.read');
  const canStatus = !self && access.permissions.includes('users.status');
  useEffect(
    () => () => reloadRequest.current?.abort(),
    [port, access.user.id, user.id, canRoles, canStatus],
  );
  const confirmation = review?.open ? review.intent : null;
  const unconfirmedStatus =
    failure?.kind === 'status' &&
    review?.intent.kind === 'status' &&
    statusOutcomeUnknown(failure.error)
      ? review.intent
      : null;
  const expectedVersion = confirmation?.user.version ?? draft?.version;
  const conflict: AccessFailure | null =
    failure?.error.reason === 'stale-version'
      ? failure
      : !unconfirmedStatus && expectedVersion !== undefined && expectedVersion !== user.version
        ? {
            kind: confirmation?.kind ?? 'roles',
            version: expectedVersion,
            error: new IdentityError('conflict', 'stale-version'),
          }
        : null;
  const actionFailure = conflict ?? failure;
  const editsBlocked = busy || conflict !== null || unconfirmedStatus !== null;
  const statusNext = user.status === 'active' ? 'disabled' : 'active';
  useRegisterDirtySource({
    pageId: `users.detail.roles:${user.id}`,
    message: () => t('identityProduct.unsaved'),
    isDirty: () => dirty,
    isSubmitting: () => pending || reloading,
  });
  function openReview(intent: AccessIntent) {
    if (editsBlocked || reloadRequest.current) return;
    setFailure(null);
    setReview((current) => ({ intent, open: true, attempt: (current?.attempt ?? 0) + 1 }));
  }
  function closeReview() {
    setReview((current) => (current ? { ...current, open: false } : null));
  }
  function cancelReview() {
    if (reloadRequest.current) {
      reloadRequest.current.abort();
      reloadRequest.current = null;
      setReloading(false);
    }
    if (conflict) setFailure(conflict);
    closeReview();
  }
  async function mutate() {
    if (!confirmation || editsBlocked || reloadRequest.current)
      throw actionFailure?.error ?? new IdentityError('unavailable');
    if (confirmation.kind === 'roles' ? !canRoles : !canStatus || dirty)
      throw new IdentityError('forbidden');
    const { kind, user: target } = confirmation;
    setPending(true);
    setFailure(null);
    try {
      const saved =
        confirmation.kind === 'roles'
          ? await port.setRoles(target.id, target.version, confirmation.roleIds)
          : await port.setStatus(target.id, target.version, confirmation.status);
      adoptUser(saved);
      setDraft(null);
      closeReview();
      const title = t(kind === 'roles' ? 'users.rolesSaved' : 'users.statusSaved');
      notify({ title, tone: 'success' });
    } catch (error) {
      const identityError =
        error instanceof IdentityError ? error : new IdentityError('unavailable');
      setFailure({ kind, version: target.version, error: identityError });
      throw identityError;
    } finally {
      setPending(false);
    }
  }
  const canRecover = unconfirmedStatus
    ? canStatus
    : conflict && (conflict.kind === 'roles' ? canRoles : canStatus);
  async function reload() {
    if (!canRecover || busy || reloadRequest.current || port.currentUserId() !== access.user.id)
      return;
    const request = new AbortController();
    reloadRequest.current = request;
    setReloading(true);
    setReloadFailure(null);
    try {
      const latest = await port.read(user.id, request.signal);
      if (
        request.signal.aborted ||
        reloadRequest.current !== request ||
        port.currentUserId() !== access.user.id
      )
        return;
      if (latest.id !== user.id) throw new IdentityError('protocol');
      if (
        latest.version < user.version ||
        (conflict && latest.version <= conflict.version) ||
        (unconfirmedStatus && latest.version < unconfirmedStatus.user.version)
      ) {
        setReloadFailure(new IdentityError('conflict', 'stale-version'));
        return;
      }
      if (
        unconfirmedStatus &&
        ((latest.version === unconfirmedStatus.user.version &&
          latest.status !== unconfirmedStatus.user.status) ||
          (latest.version === user.version && latest.status !== user.status))
      )
        throw new IdentityError('protocol');
      adoptUser(latest);
      setDraft(null);
      setFailure(null);
      if (unconfirmedStatus && latest.status !== unconfirmedStatus.status) {
        setReview((current) =>
          current?.intent === unconfirmedStatus
            ? {
                ...current,
                intent: { ...unconfirmedStatus, user: latest },
                attempt: current.attempt + 1,
                statusRechecked: true,
              }
            : current,
        );
      } else {
        closeReview();
        if (unconfirmedStatus)
          notify({
            title: t('users.statusVerified', { status: t(`identityProduct.${latest.status}`) }),
            tone: 'success',
          });
      }
    } catch (error) {
      if (
        request.signal.aborted ||
        reloadRequest.current !== request ||
        port.currentUserId() !== access.user.id
      )
        return;
      const issue = error instanceof IdentityError ? error : new IdentityError('unavailable');
      if (issue.code === 'forbidden' || issue.code === 'not-found') denyDetail(issue);
      else setReloadFailure(issue);
    } finally {
      if (reloadRequest.current === request) {
        reloadRequest.current = null;
        setReloading(false);
      }
    }
  }
  const recovery = canRecover ? (
    <>
      {unconfirmedStatus ? <p>{t('users.checkStatusBeforeRetry')}</p> : null}
      {reloadFailure?.reason === 'stale-version' ? (
        <p role="alert" className="text-danger">
          {t('users.recordStillOutdated')}
        </p>
      ) : (
        <IdentityMutationError error={reloadFailure} />
      )}
      <div>
        <Action
          variant="secondary"
          size="sm"
          disabled={busy}
          loading={reloading}
          onPress={() => void reload()}
        >
          {t(
            unconfirmedStatus
              ? 'users.checkCurrentStatus'
              : conflict?.kind === 'roles'
                ? 'users.replaceRoleDraft'
                : 'users.readLatestAccount',
          )}
        </Action>
      </div>
    </>
  ) : null;
  const feedback = (
    <>
      <IdentityMutationError error={actionFailure?.error ?? null} />
      {recovery}
    </>
  );
  const intent = review?.intent;
  const statusReview = intent?.kind === 'status';
  return (
    <>
      <Section title={t('identityProduct.roles')} description={t('users.rolesDescription')}>
        <div className="grid gap-4 p-5">
          {!confirmation && actionFailure?.kind === 'roles' ? feedback : null}
          {self ? (
            <p className="text-sm text-ink-muted">{t('identityProduct.selfProtected')}</p>
          ) : !canRoles ? (
            <p className="text-sm text-ink-muted">{t('identityProduct.readonly')}</p>
          ) : null}
          <fieldset className="grid gap-3" disabled={!canRoles || editsBlocked}>
            <legend className="sr-only">{t('identityProduct.roles')}</legend>
            <div data-reveal-items className="grid gap-3 sm:grid-cols-3">
              {roles.map((role) => (
                <CheckboxField
                  key={role.id}
                  label={roleLabel(role.id)}
                  checked={selected.includes(role.id)}
                  disabled={
                    !canRoles ||
                    editsBlocked ||
                    (!selected.includes(role.id) &&
                      role.permissions.some(
                        (permission) => !access.permissions.includes(permission),
                      ))
                  }
                  onCheckedChange={(checked) => {
                    if (editsBlocked || reloadRequest.current) return;
                    const roleIds = checked
                      ? [...selected, role.id]
                      : selected.filter((id) => id !== role.id);
                    const sameRoles =
                      roleIds.length === user.roleIds.length &&
                      roleIds.every((id) => user.roleIds.includes(id));
                    setDraft(sameRoles ? null : { roleIds, version: user.version });
                  }}
                />
              ))}
            </div>
          </fieldset>
          {canRoles ? (
            <div className="flex flex-wrap items-center gap-3">
              <OverlayTriggerAction
                disabled={!dirty || selected.length === 0 || editsBlocked}
                onPress={() =>
                  openReview({
                    kind: 'roles',
                    user,
                    roleIds: selected,
                    roleNames: selected.map(roleLabel).join(' / '),
                  })
                }
              >
                {t('users.saveRoles')}
              </OverlayTriggerAction>
              <Action
                variant="quiet"
                disabled={!draft || editsBlocked}
                onPress={() => {
                  if (editsBlocked || reloadRequest.current) return;
                  setDraft(null);
                  setFailure(null);
                }}
              >
                {t('identityProduct.reset')}
              </Action>
            </div>
          ) : null}
        </div>
      </Section>
      <Section title={t('users.manageStatus')} description={t('users.statusDescription')}>
        <div className="grid gap-3 p-5">
          {!confirmation && actionFailure?.kind === 'status' ? feedback : null}
          <StatusPill tone={user.status === 'active' ? 'success' : 'neutral'}>
            {t(`identityProduct.${user.status}`)}
          </StatusPill>
          {canStatus ? (
            <OverlayTriggerAction
              tone={statusNext === 'disabled' ? 'danger' : 'default'}
              disabled={dirty || editsBlocked}
              onPress={() => openReview({ kind: 'status', user, status: statusNext })}
            >
              {t(statusNext === 'disabled' ? 'users.disable' : 'users.enable')}
            </OverlayTriggerAction>
          ) : (
            <p className="text-sm text-ink-muted">
              {t(self ? 'identityProduct.selfProtected' : 'identityProduct.readonly')}
            </p>
          )}
          {dirty ? (
            <p className="text-sm text-ink-muted">{t('users.saveRolesBeforeStatus')}</p>
          ) : null}
        </div>
      </Section>
      <ConfirmDialog
        key={review?.attempt ?? 0}
        triggerLabel=""
        title={t(statusReview ? 'users.confirmStatus' : 'users.confirmRoles')}
        description={
          statusReview
            ? t('users.confirmStatusDescription', { name: intent.user.name })
            : t('users.rolesDescription')
        }
        impact={
          intent ? (
            <div className="grid gap-3">
              <p>
                {statusReview
                  ? t('users.statusImpact', {
                      email: intent.user.email,
                      status: t(`identityProduct.${intent.status}`),
                    })
                  : t('users.rolesImpact', { email: intent.user.email, roles: intent.roleNames })}
              </p>
              {statusReview && review?.statusRechecked && !unconfirmedStatus && !conflict ? (
                <p role="status">
                  {t('users.statusReconfirm', {
                    status: t(`identityProduct.${intent.user.status}`),
                  })}
                </p>
              ) : null}
              {confirmation ? feedback : null}
            </div>
          ) : null
        }
        tone={statusReview && intent.status === 'disabled' ? 'danger' : 'primary'}
        cancelLabel={t('identityProduct.cancel')}
        confirmLabel={t('identityProduct.save')}
        failureMessage={t(
          unconfirmedStatus
            ? 'users.statusOutcomeUnknown'
            : conflict
              ? 'users.accountChanged'
              : 'users.failure',
        )}
        isOpen={confirmation !== null}
        onOpenChange={(open) => {
          if (!open) cancelReview();
        }}
        confirmDisabled={editsBlocked || (statusReview ? !canStatus || dirty : !canRoles)}
        onConfirm={mutate}
      />
    </>
  );
}

export function UserDetailPage({
  id,
  listContext = null,
}: Readonly<{ id: string | null; listContext?: string | null }>) {
  const { t, locale } = useFrontendTranslation();
  const port = useIdentityPort();
  const administration = useAdministration();
  const { navigate } = usePluginNavigation();
  const workbench = useWorkbenchPort();
  const preferences = usePreferencesPort<Preferences>().getSnapshot();
  const [refreshedUser, setRefreshedUser] = useState<Readonly<{
    owner: string;
    user: DirectoryUser;
  }> | null>(null);
  const [accessCheck, setAccessCheck] = useState(0);
  const [deniedRead, setDeniedRead] = useState<Readonly<{
    owner: string;
    target: string;
    accessCheck: number;
    error: IdentityError;
  }> | null>(null);
  const query = useIdentityQuery(`users.detail:${id ?? ''}:${accessCheck}`, async (service) => {
    const { identifierSchema } = await import('../../../src/identity/model');
    const access = await service.access();
    if (!access.permissions.includes('users.read')) throw new IdentityError('forbidden');
    if (!id || !identifierSchema.safeParse(id).success) throw new IdentityError('not-found');
    const [user, roles] = await Promise.all([
      service.read(id),
      access.permissions.includes('roles.read') ? service.roles() : [],
    ]);
    return { user, access, roles, accessCheck };
  });
  const favoritePath = `/users/detail?id=${encodeURIComponent(id ?? '')}`;
  const isFavorite = useSyncExternalStore(
    (listener) => workbench.subscribe(listener),
    () => workbench.isFavorite(favoritePath),
    () => false,
  );
  const queried = query.data;
  // 显式读取被拒后，只接受用户重试发起的新取数结果。
  const denial =
    deniedRead?.owner === port.currentUserId() &&
    deniedRead.target === id &&
    (!queried || queried.accessCheck <= deniedRead.accessCheck)
      ? deniedRead
      : null;
  const checkingDenial = denial && accessCheck > denial.accessCheck && query.loading;
  const authorized = denial ? null : queried;
  const data =
    authorized &&
    refreshedUser?.owner === authorized.access.user.id &&
    refreshedUser.user.id === authorized.user.id &&
    refreshedUser.user.version > authorized.user.version
      ? { ...authorized, user: refreshedUser.user }
      : authorized;
  const roleLabel = (roleId: string) =>
    ['administrator', 'operator', 'viewer'].includes(roleId)
      ? t(`identityProduct.roleNames.${roleId}`)
      : (data?.roles.find((role) => role.id === roleId)?.name ?? roleId);
  const timestamp = (value: string) => (
    <time dateTime={value}>
      {formatDate(
        locale,
        value,
        preferences.localeRegion.timeZone === 'auto'
          ? {}
          : { timeZone: preferences.localeRegion.timeZone },
      )}{' '}
      · {formatTimeOfDay(locale, preferences.localeRegion, value)}
    </time>
  );
  return (
    <Page>
      <PageHeader
        eyebrow={t('users.eyebrow')}
        title={data?.user.name ?? t('users.detail')}
        description={t('users.detailDescription')}
        actions={
          <>
            <RouteLink target={route('users', {}, { query: readUserListContext(listContext) })}>
              {t('users.back')}
            </RouteLink>
            {data?.access.permissions.includes('users.update') ? (
              <RouteLink
                target={route(
                  'users.edit',
                  {},
                  { query: { id: data.user.id, ...(listContext ? { list: listContext } : {}) } },
                )}
              >
                {t('users.edit')}
              </RouteLink>
            ) : null}
            {data ? (
              <IconAction
                label={t(isFavorite ? 'users.removeFavorite' : 'users.favorite')}
                onPress={() =>
                  workbench.toggleFavorite({ pathname: favoritePath, title: data.user.name })
                }
              >
                <span aria-hidden="true">{isFavorite ? '★' : '☆'}</span>
              </IconAction>
            ) : null}
          </>
        }
      />
      <IdentityModeNotice mode={port.mode} />
      {query.error || !data ? (
        <IdentityQueryState
          error={checkingDenial ? null : (query.error ?? denial?.error ?? null)}
          retry={denial ? () => setAccessCheck((check) => check + 1) : query.reload}
        />
      ) : (
        <>
          <Section title={t('users.details')}>
            <div className="p-5">
              <DescriptionList
                label={t('users.details')}
                columns={2}
                items={[
                  { id: 'id', term: t('users.id'), description: data.user.id },
                  { id: 'email', term: t('identityProduct.email'), description: data.user.email },
                  {
                    id: 'status',
                    term: t('identityProduct.status'),
                    description: (
                      <StatusPill tone={data.user.status === 'active' ? 'success' : 'neutral'}>
                        {t(`identityProduct.${data.user.status}`)}
                      </StatusPill>
                    ),
                  },
                  {
                    id: 'roles',
                    term: t('identityProduct.roles'),
                    description: data.user.roleIds.map(roleLabel).join(' / '),
                  },
                  {
                    id: 'created',
                    term: t('users.createdAt'),
                    description: timestamp(data.user.createdAt),
                  },
                  {
                    id: 'updated',
                    term: t('users.updatedAt'),
                    description: timestamp(data.user.updatedAt),
                  },
                ]}
              />
            </div>
          </Section>
          <UserAccessActions
            key={`${data.access.user.id}:${data.user.id}`}
            user={data.user}
            roles={data.roles}
            access={data.access}
            refreshing={query.loading}
            adoptUser={(user) => setRefreshedUser({ owner: data.access.user.id, user })}
            denyDetail={(error) => {
              setRefreshedUser(null);
              setDeniedRead({
                owner: data.access.user.id,
                target: data.user.id,
                accessCheck,
                error,
              });
            }}
          />
          {administration &&
          data.user.id !== data.access.user.id &&
          data.access.nativePermissions?.includes('iam:account:self:read') &&
          data.access.nativePermissions.includes('iam:session:read') ? (
            <AccountSessionsSection
              key={`${data.access.user.id}:${data.user.id}:${data.user.version}`}
              port={administration}
              accountId={data.user.id}
              accountLabel={data.user.email}
              canRevoke={
                !query.loading &&
                data.user.status === 'active' &&
                data.access.nativePermissions.includes('iam:session:revoke')
              }
              timestamp={timestamp}
            />
          ) : null}
          {administration && data.access.nativePermissions?.includes('iam:account:write') ? (
            <AccountAdministrationActions
              key={`${data.user.id}:${data.user.version}`}
              user={data.user}
              self={data.user.id === data.access.user.id}
              refresh={query.reload}
              onArchived={() => navigate(route('users'))}
              refreshing={query.loading}
            />
          ) : null}
        </>
      )}
    </Page>
  );
}
