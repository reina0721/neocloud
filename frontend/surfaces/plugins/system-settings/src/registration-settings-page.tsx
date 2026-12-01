'use client';
import { formatDate } from '@neocloud/i18n';
import { usePreferencesPort } from '@neocloud/plugin-framework/preferences';
import type { Preferences } from '@neocloud/surface/preferences-model';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  FoundationForm,
  FoundationControlledField,
  useFoundationForm,
} from '@neocloud/form-foundation';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Page, PageHeader, Section } from '@neocloud/surface-foundation/layout';
import { FormActions } from '@neocloud/surface-foundation/form-actions';
import { SelectField, SwitchField, type SelectOption } from '@neocloud/ui-adapter/form-field';
import { Action } from '@neocloud/ui-adapter/action';
import { DescriptionList } from '@neocloud/ui-adapter/description-list';
import { StatusPill } from '@neocloud/ui-adapter/status-pill';
import { ConfirmDialog } from '@neocloud/ui-adapter/overlays';
import { useFeedback } from '@neocloud/ui-adapter/feedback-context';
import { useRegisterDirtySource } from '@neocloud/plugin-framework/leave-confirm';
import {
  IdentityError,
  useIdentityPort,
  type RegistrationConfiguration,
  type RegistrationSettings,
  type RegistrationSettingsInput,
  type IdentityPort,
} from '@neocloud/surface/identity/runtime';
import { useIdentityQueryWithSnapshot } from '../../../src/identity/use-query';
import { SettingsSections } from './settings-sections';
import { PasswordPolicySection } from './password-policy';
import {
  IdentityModeNotice,
  IdentityQueryState,
  IdentityMutationError,
} from '../../../src/identity/query-state';

type RegistrationCatalog =
  | { kind: 'ready'; roleOptions: RegistrationConfiguration['roleOptions'] }
  | { kind: 'forbidden' }
  | { kind: 'unavailable'; error: IdentityError };

type RegistrationSnapshot = Readonly<{
  settings: RegistrationSettings;
  catalog: RegistrationCatalog;
}>;

async function readRegistrationSnapshot(
  port: Pick<IdentityPort, 'registrationSettings' | 'registrationConfiguration'>,
  canReadRoles: boolean,
): Promise<RegistrationSnapshot> {
  if (!canReadRoles)
    return { settings: await port.registrationSettings(), catalog: { kind: 'forbidden' } };
  try {
    const { settings, roleOptions } = await port.registrationConfiguration();
    return { settings, catalog: { kind: 'ready', roleOptions } };
  } catch (error) {
    const issue = error instanceof IdentityError ? error : new IdentityError('unavailable');
    if (issue.code === 'unauthenticated') throw issue;
    return {
      settings: await port.registrationSettings(),
      catalog:
        issue.code === 'forbidden' ? { kind: 'forbidden' } : { kind: 'unavailable', error: issue },
    };
  }
}

function UnavailableCatalog({
  roleId,
  catalog,
  refreshing,
  busy,
  retry,
}: Readonly<{
  roleId: string;
  catalog: Exclude<RegistrationCatalog, { kind: 'ready' }>;
  refreshing: boolean;
  busy: boolean;
  retry: () => void;
}>) {
  const { t } = useFrontendTranslation();
  return (
    <div className="grid max-w-xl gap-3">
      <p className="text-sm text-ink-muted">
        {t(
          catalog.kind === 'forbidden'
            ? 'systemSettings.catalogForbidden'
            : 'systemSettings.catalogUnavailable',
        )}
      </p>
      <DescriptionList
        label={t('systemSettings.title')}
        columns={1}
        items={[
          {
            id: 'default-role',
            term: t('systemSettings.role'),
            description: roleId || t('systemSettings.unsetRole'),
          },
        ]}
      />
      {catalog.kind === 'unavailable' ? (
        <IdentityMutationError
          error={catalog.error}
          recovery={
            <Action
              variant="secondary"
              size="sm"
              disabled={busy}
              loading={refreshing}
              onPress={retry}
            >
              {t('identityProduct.retry')}
            </Action>
          }
        />
      ) : null}
    </div>
  );
}

function SettingsForm({
  snapshot,
  allowed,
  canReadRoles,
  refreshing,
  refreshError,
  retry,
}: Readonly<{
  snapshot: RegistrationSnapshot;
  allowed: boolean;
  canReadRoles: boolean;
  refreshing: boolean;
  refreshError: IdentityError | null;
  retry: () => void;
}>) {
  const { t, locale } = useFrontendTranslation();
  const region = usePreferencesPort<Preferences>().getSnapshot().localeRegion;
  const port = useIdentityPort();
  const { notify } = useFeedback();
  const [baseline, setBaseline] = useState(snapshot.settings);
  const [reloaded, setReloaded] = useState<{
    previous: RegistrationSnapshot;
    current: RegistrationSnapshot;
  } | null>(null);
  const { catalog, settings } = reloaded?.previous === snapshot ? reloaded.current : snapshot;
  const roleOptions = catalog.kind === 'ready' ? catalog.roleOptions : null;
  const saved = settings.version >= baseline.version ? settings : baseline;
  const observed = useRef({ version: saved.version, baseline, refreshing, roleOptions });
  useLayoutEffect(() => {
    observed.current = { version: saved.version, baseline, refreshing, roleOptions };
  }, [baseline, refreshing, roleOptions, saved.version]);
  const registrationBlocked = saved.enabled && !saved.available;
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<IdentityError | null>(null);
  const [reloadFailure, setReloadFailure] = useState<IdentityError | null>(null);
  const reloadRequest = useRef<symbol | null>(null);
  const accessScope = useRef<symbol | null>(null);
  const [invalidRole, setInvalidRole] = useState(false);
  const [confirmation, setConfirmation] = useState<RegistrationSettingsInput | null>(null);
  const [reviewAttempt, setReviewAttempt] = useState(0);
  const directoryAllowed = canReadRoles && snapshot.catalog.kind !== 'forbidden';
  const [previousAccess, setPreviousAccess] = useState({ allowed, directoryAllowed });
  if (previousAccess.allowed !== allowed || previousAccess.directoryAllowed !== directoryAllowed) {
    setPreviousAccess({ allowed, directoryAllowed });
    setConfirmation(null);
    setPending(false);
  }
  useLayoutEffect(() => {
    accessScope.current = allowed ? Symbol() : null;
    return () => {
      accessScope.current = null;
      reloadRequest.current = null;
    };
  }, [allowed, directoryAllowed, port]);
  const busy = pending || refreshing;
  const form = useFoundationForm<RegistrationSettingsInput>({
    schema: () =>
      import('../../../src/identity/model').then(
        (module) => module.registrationSettingsInputSchema,
      ),
    defaultValues: {
      enabled: settings.enabled,
      defaultRoleId: settings.defaultRoleId,
      version: settings.version,
    },
  });
  useRegisterDirtySource({
    pageId: 'system-settings.registration',
    message: () => t('identityProduct.unsaved'),
    isDirty: () => form.isDirty,
    isSubmitting: () => pending,
  });
  const options: SelectOption[] = [
    { value: '', label: t('systemSettings.unsetRole') },
    ...(roleOptions ?? []).map((role) => ({
      value: role.id,
      label:
        port.mode === 'mock' && ['administrator', 'operator', 'viewer'].includes(role.id)
          ? t(`identityProduct.roleNames.${role.id}`)
          : role.name,
      disabled: !role.eligible,
      ...(role.reason ? { description: t(`systemSettings.roleReasons.${role.reason}`) } : {}),
    })),
  ];
  if (
    roleOptions &&
    baseline.defaultRoleId &&
    !roleOptions.some((role) => role.id === baseline.defaultRoleId)
  )
    options.push({
      value: baseline.defaultRoleId,
      label: t('systemSettings.missingRole', { id: baseline.defaultRoleId }),
      description: t('systemSettings.roleReasons.missing-role'),
      disabled: true,
    });
  const newerPolicy = saved.version > baseline.version;
  const reason = newerPolicy ? 'stale-version' : failure?.reason;
  const policyFailure = newerPolicy ? new IdentityError('conflict', 'stale-version') : failure;
  const requiresReload =
    reason === 'stale-version' ||
    reason === 'protected-role' ||
    reason === 'inactive-role' ||
    reason === 'missing-role' ||
    reason === 'restricted-permissions';
  const roleChangeNeedsCatalog = (roleId: string) =>
    roleOptions === null && roleId !== baseline.defaultRoleId;
  const unconfirmedRoleChange = confirmation && roleChangeNeedsCatalog(confirmation.defaultRoleId);
  function eligibleRole(values: RegistrationSettingsInput) {
    const { defaultRoleId: roleId } = values;
    if (!values.enabled && (!roleId || roleId === baseline.defaultRoleId)) return true;
    // 未读取目录时只能沿用已保存角色，资格由服务端复核。
    return roleOptions
      ? roleOptions.some((role) => role.id === roleId && role.eligible)
      : roleId !== '';
  }
  const confirmedRoleUnavailable = confirmation !== null && !eligibleRole(confirmation);
  async function reload() {
    if (!requiresReload || !accessScope.current || busy || reloadRequest.current) return;
    const request = Symbol();
    reloadRequest.current = request;
    setPending(true);
    setReloadFailure(null);
    try {
      const current = await readRegistrationSnapshot(port, directoryAllowed);
      if (reloadRequest.current !== request) return;
      const latest = current.settings;
      if (
        latest.version < observed.current.version ||
        (reason === 'stale-version' && latest.version === baseline.version)
      ) {
        setReloadFailure(new IdentityError('conflict', 'stale-version'));
        return;
      }
      setReloaded({ previous: snapshot, current });
      setBaseline(latest);
      form.reset({
        enabled: latest.enabled,
        defaultRoleId: latest.defaultRoleId,
        version: latest.version,
      });
      setInvalidRole(false);
      setFailure(null);
      setConfirmation(null);
    } catch (error) {
      if (reloadRequest.current === request)
        setReloadFailure(error instanceof IdentityError ? error : new IdentityError('unavailable'));
    } finally {
      if (reloadRequest.current === request) {
        reloadRequest.current = null;
        setPending(false);
      }
    }
  }
  async function save() {
    const scope = accessScope.current;
    if (
      !confirmation ||
      !scope ||
      busy ||
      requiresReload ||
      unconfirmedRoleChange ||
      confirmedRoleUnavailable ||
      reloadRequest.current
    )
      throw policyFailure ?? new IdentityError(allowed ? 'unavailable' : 'forbidden');
    setPending(true);
    try {
      const saved = await port.updateRegistrationSettings(confirmation);
      if (accessScope.current !== scope) throw new IdentityError('forbidden');
      setBaseline(saved);
      form.reset({
        enabled: saved.enabled,
        defaultRoleId: saved.defaultRoleId,
        version: saved.version,
      });
      setConfirmation(null);
      setFailure(null);
      notify({ title: t('systemSettings.saved'), tone: 'success' });
    } catch (error) {
      const problem = error instanceof IdentityError ? error : new IdentityError('unavailable');
      if (accessScope.current === scope) setFailure(problem);
      throw problem;
    } finally {
      if (accessScope.current === scope) setPending(false);
    }
  }
  const recovery =
    requiresReload && allowed ? (
      <div className="grid justify-items-start gap-2">
        {reloadFailure?.reason === 'stale-version' ? (
          <p role="alert" className="text-danger">
            {t('systemSettings.policyStillOutdated')}
          </p>
        ) : (
          <IdentityMutationError error={reloadFailure} />
        )}
        <Action
          variant="secondary"
          size="sm"
          disabled={busy}
          loading={pending}
          onPress={() => void reload()}
        >
          {t('systemSettings.replacePolicyDraft')}
        </Action>
      </div>
    ) : null;
  const refreshFeedback = refreshError ? (
    <IdentityMutationError
      error={refreshError}
      recovery={
        <Action variant="secondary" size="sm" onPress={retry}>
          {t('identityProduct.retry')}
        </Action>
      }
    />
  ) : null;
  return (
    <Section
      title={t('systemSettings.title')}
      description={t('systemSettings.description')}
      action={
        <div className="flex items-center gap-2">
          <StatusPill
            tone={registrationBlocked ? 'warning' : saved.available ? 'success' : 'neutral'}
          >
            {t(
              registrationBlocked
                ? 'systemSettings.blocked'
                : saved.available
                  ? 'systemSettings.open'
                  : 'systemSettings.closed',
            )}
          </StatusPill>
          <span className="text-xs tabular-nums text-ink-muted">
            {formatDate(
              locale,
              saved.updatedAt,
              region.timeZone === 'auto' ? {} : { timeZone: region.timeZone },
            )}
          </span>
        </div>
      }
    >
      <FoundationForm
        form={form}
        className="grid gap-6 p-5 sm:p-6"
        onSubmit={(values) => {
          const latest = observed.current;
          if (
            !accessScope.current ||
            busy ||
            requiresReload ||
            reloadRequest.current ||
            latest.refreshing ||
            latest.baseline !== baseline ||
            latest.roleOptions !== roleOptions ||
            latest.version > baseline.version
          )
            return;
          if (roleChangeNeedsCatalog(values.defaultRoleId)) return;
          if (!eligibleRole(values)) {
            setInvalidRole(true);
            return;
          }
          setFailure(null);
          setConfirmation(values);
          setReviewAttempt((attempt) => attempt + 1);
        }}
      >
        {!allowed ? <p className="text-sm text-ink-muted">{t('systemSettings.readonly')}</p> : null}
        {registrationBlocked ? (
          <p role="status" className="text-sm text-ink-muted">
            {t('systemSettings.blockedDescription')}
          </p>
        ) : null}
        {!confirmation ? (
          <>
            {refreshFeedback}
            <IdentityMutationError error={policyFailure} />
            {recovery}
          </>
        ) : null}
        <FoundationControlledField form={form} name="enabled">
          {(field) => (
            <div className="max-w-xl">
              <SwitchField
                label={t('systemSettings.enabled')}
                description={t('systemSettings.enabledHint')}
                checked={field.value}
                onCheckedChange={(checked) => {
                  field.onChange(checked);
                  setInvalidRole(false);
                }}
                disabled={
                  !allowed || busy || (!roleOptions && !baseline.defaultRoleId && !field.value)
                }
              />
            </div>
          )}
        </FoundationControlledField>
        <FoundationControlledField form={form} name="defaultRoleId">
          {(field) => {
            const selected = roleOptions?.find((role) => role.id === field.value);
            const description = options.find((option) => option.value === field.value)?.description;
            const hiddenRoleDraft = roleChangeNeedsCatalog(field.value);
            return (
              <>
                {catalog.kind === 'ready' ? (
                  <div className="grid max-w-xl min-w-0 gap-3">
                    <SelectField
                      label={t('systemSettings.role')}
                      hint={description ?? t('systemSettings.roleHint')}
                      value={field.value}
                      onValueChange={(id) => {
                        field.onChange(id);
                        setInvalidRole(false);
                      }}
                      disabled={!allowed || busy}
                      options={options}
                      {...(invalidRole || form.hasError('defaultRoleId')
                        ? { error: t('systemSettings.invalid') }
                        : {})}
                    />
                    {selected ? (
                      <div className="rounded-control border border-border/60 bg-surface-muted/30 p-3 text-xs text-ink-muted">
                        <p className="font-semibold text-ink">{t('systemSettings.permissions')}</p>
                        {selected.permissionKeys.length ? (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {selected.permissionKeys.map((permission) => (
                              <span
                                key={permission}
                                className="break-all rounded border border-border/80 bg-surface px-2 py-0.5 text-ink-muted"
                              >
                                {t(`management.permissions.${permission}`, {
                                  defaultValue: permission,
                                })}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-1">{t('systemSettings.noPermissions')}</p>
                        )}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <>
                    <UnavailableCatalog
                      roleId={saved.defaultRoleId}
                      catalog={catalog}
                      busy={busy}
                      refreshing={refreshing}
                      retry={retry}
                    />
                    {allowed && !saved.defaultRoleId ? (
                      <p className="text-sm text-ink-muted">
                        {t('systemSettings.catalogRoleRequired')}
                      </p>
                    ) : null}
                    {hiddenRoleDraft ? (
                      <p role="alert" className="text-sm text-danger">
                        {t('systemSettings.hiddenRoleDraft')}
                      </p>
                    ) : null}
                  </>
                )}
                <FormActions
                  primary={
                    <Action
                      type="submit"
                      disabled={
                        !allowed || !form.isDirty || busy || requiresReload || hiddenRoleDraft
                      }
                    >
                      {t('systemSettings.save')}
                    </Action>
                  }
                  secondary={
                    <Action
                      variant="quiet"
                      disabled={busy || requiresReload}
                      onPress={() => {
                        if (busy || requiresReload || reloadRequest.current) return;
                        form.reset({
                          enabled: baseline.enabled,
                          defaultRoleId: baseline.defaultRoleId,
                          version: baseline.version,
                        });
                        setInvalidRole(false);
                        setFailure(null);
                      }}
                    >
                      {t('systemSettings.reset')}
                    </Action>
                  }
                />
              </>
            );
          }}
        </FoundationControlledField>
      </FoundationForm>
      <ConfirmDialog
        key={reviewAttempt}
        triggerLabel=""
        title={t('systemSettings.confirm')}
        description={t('systemSettings.description')}
        impact={
          <div className="grid gap-3">
            <p>
              {!roleOptions && confirmation && !unconfirmedRoleChange
                ? t('systemSettings.statusOnlyImpact', {
                    status: t(
                      confirmation.enabled ? 'systemSettings.open' : 'systemSettings.closed',
                    ),
                    role: baseline.defaultRoleId || t('systemSettings.unsetRole'),
                  })
                : t('systemSettings.impact')}
            </p>
            {unconfirmedRoleChange ? (
              <p role="alert">{t('systemSettings.hiddenRoleDraft')}</p>
            ) : confirmedRoleUnavailable ? (
              <p role="alert">{t('systemSettings.invalid')}</p>
            ) : null}
            {refreshFeedback}
            {recovery}
          </div>
        }
        cancelLabel={t('systemSettings.cancel')}
        confirmLabel={t('systemSettings.save')}
        failureMessage={
          requiresReload && policyFailure
            ? t('identityProduct.failureWithReason', {
                error: t(`identityProduct.errors.${policyFailure.code}`),
                reason: t(`identityProduct.reasons.${reason}`),
              })
            : t('systemSettings.failure')
        }
        isOpen={allowed && confirmation !== null}
        onOpenChange={(open) => {
          if (open) return;
          if (reloadRequest.current) {
            reloadRequest.current = null;
            setPending(false);
          }
          setConfirmation(null);
        }}
        confirmDisabled={
          !allowed ||
          busy ||
          requiresReload ||
          Boolean(unconfirmedRoleChange) ||
          confirmedRoleUnavailable
        }
        onConfirm={save}
      />
    </Section>
  );
}
export function RegistrationSettingsPage() {
  const { t } = useFrontendTranslation();
  const port = useIdentityPort();
  const query = useIdentityQueryWithSnapshot('registration-settings', async (service) => {
    const access = await service.access();
    if (!access.permissions.includes('settings.read')) throw new IdentityError('forbidden');
    const canReadRoles = access.permissions.includes('roles.read');
    const snapshot = await readRegistrationSnapshot(service, canReadRoles);
    return { snapshot, canReadRoles, allowed: access.permissions.includes('settings.update') };
  });
  const current = query.data ?? query.retained;
  return (
    <Page>
      <PageHeader title={t('systemSettings.nav')} description={t('systemSettings.description')} />
      {port.mode === 'backend' ? <SettingsSections active="registration" /> : null}
      <IdentityModeNotice mode={port.mode} />
      {port.mode === 'backend' ? (
        <PasswordPolicySection key={`password-policy:${query.accountId ?? ''}`} />
      ) : null}
      {!current ? (
        <IdentityQueryState error={query.error} retry={query.reload} />
      ) : (
        <SettingsForm
          key={query.accountId}
          snapshot={current.snapshot}
          allowed={current.allowed}
          canReadRoles={current.canReadRoles}
          refreshing={query.loading || query.retained !== null}
          refreshError={query.error}
          retry={query.reload}
        />
      )}
    </Page>
  );
}
