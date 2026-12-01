'use client';
import { useEffect, useRef, useState } from 'react';
import {
  FoundationForm,
  FoundationControlledField,
  useFoundationForm,
} from '@neocloud/form-foundation';
import { useFrontendTranslation, formatNumber } from '@neocloud/i18n';
import { Page, PageHeader, Section } from '@neocloud/surface-foundation/layout';
import { FormActions } from '@neocloud/surface-foundation/form-actions';
import { TextField, CheckboxField } from '@neocloud/ui-adapter/form-field';
import { Action } from '@neocloud/ui-adapter/action';
import { ConfirmDialog } from '@neocloud/ui-adapter/overlays';
import { useFeedback } from '@neocloud/ui-adapter/feedback-context';
import { route, RouteLink, usePluginNavigation } from '@neocloud/plugin-framework/plugin';
import { useRegisterDirtySource } from '@neocloud/plugin-framework/leave-confirm';
import {
  IdentityError,
  permissionCodes,
  defaultUserQuery,
  useIdentityPort,
  type DirectoryRole,
  type IdentityAccess,
  type RoleInput,
} from '@neocloud/surface/identity/runtime';
import { useIdentityQuery } from '../../../src/identity/use-query';
import {
  IdentityModeNotice,
  IdentityQueryState,
  IdentityMutationError,
} from '../../../src/identity/query-state';
import { useAdministration } from '../../../src/administration/context';

function RoleForm({
  role,
  access,
  members,
  nameOnly,
}: Readonly<{
  role?: DirectoryRole;
  access: IdentityAccess;
  members: number | null;
  nameOnly: boolean;
}>) {
  const port = useIdentityPort();
  const administration = useAdministration();
  const { t, locale } = useFrontendTranslation();
  const { navigate } = usePluginNavigation();
  const { notify } = useFeedback();
  const committed = useRef(false);
  const [baseline, setBaseline] = useState(role);
  const [failure, setFailure] = useState<IdentityError | null>(null);
  const [reloadFailure, setReloadFailure] = useState<IdentityError | null>(null);
  const [confirmation, setConfirmation] = useState<RoleInput | null>(null);
  const [reviewAttempt, setReviewAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [reloaded, setReloaded] = useState(false);
  const reloadRequest = useRef<AbortController>(null);
  useEffect(() => () => reloadRequest.current?.abort(), [port]);
  const busy = pending || reloading;
  const stale =
    Boolean(baseline) &&
    failure?.code === 'conflict' &&
    (nameOnly || failure.reason === 'stale-version');
  const added =
    confirmation?.permissions.filter((permission) => !baseline?.permissions.includes(permission)) ??
    [];
  const removed =
    baseline?.permissions.filter((permission) => !confirmation?.permissions.includes(permission)) ??
    [];
  const allowed =
    access.permissions.includes(baseline ? 'roles.update' : 'roles.create') &&
    !baseline?.protected &&
    !access.user.roleIds.includes(baseline?.id ?? '');
  const defaults: RoleInput = {
    name: baseline?.name ?? '',
    permissions: baseline?.permissions ?? [],
  };
  const form = useFoundationForm<RoleInput>({
    schema: async () => (await import('../../../src/identity/model')).roleInputSchema,
    defaultValues: defaults,
    interaction: allowed ? 'editable' : 'readonly',
  });
  useRegisterDirtySource({
    pageId: `roles.edit:${role?.id ?? 'create'}`,
    message: () => t('identityProduct.unsaved'),
    isDirty: () => form.isDirty && !committed.current,
    isSubmitting: () => busy,
  });
  async function save() {
    if (!confirmation || !allowed || busy || stale || reloadRequest.current)
      throw failure ?? new IdentityError('unavailable');
    setPending(true);
    setFailure(null);
    try {
      let roleId: string;
      if (nameOnly) {
        if (!baseline || !administration) throw new IdentityError('unavailable');
        await administration.renameRole(baseline.id, baseline.version, confirmation.name);
        roleId = baseline.id;
      } else {
        const saved = baseline
          ? await port.updateRole(baseline.id, { ...confirmation, version: baseline.version })
          : await port.createRole(confirmation);
        setBaseline(saved);
        form.reset({ name: saved.name, permissions: saved.permissions });
        roleId = saved.id;
      }
      committed.current = true;
      notify({ title: t(nameOnly ? 'roles.renamed' : 'roles.saved'), tone: 'success' });
      navigate(route('roles.detail', {}, { query: { id: roleId } }));
    } catch (error) {
      const failure = error instanceof IdentityError ? error : new IdentityError('unavailable');
      setFailure(failure);
      throw failure;
    } finally {
      setPending(false);
    }
  }
  async function reload() {
    if (!baseline || !stale || !allowed || busy || reloadRequest.current) return;
    const controller = new AbortController();
    reloadRequest.current = controller;
    setReloading(true);
    setReloadFailure(null);
    try {
      const latest = await port.readRole(baseline.id, controller.signal);
      if (controller.signal.aborted) return;
      if (latest.id !== baseline.id || latest.version <= baseline.version)
        throw new IdentityError('protocol');
      setBaseline(latest);
      form.reset({ name: latest.name, permissions: latest.permissions });
      committed.current = false;
      setFailure(null);
      setConfirmation(null);
      setReloaded(true);
    } catch (error) {
      if (!controller.signal.aborted)
        setReloadFailure(error instanceof IdentityError ? error : new IdentityError('unavailable'));
    } finally {
      if (reloadRequest.current === controller) {
        reloadRequest.current = null;
        setReloading(false);
      }
    }
  }
  const recovery =
    stale && allowed ? (
      <>
        {reloadFailure ? (
          <p>
            {t('roles.reloadFailed', {
              error: t(`identityProduct.errors.${reloadFailure.code}`),
            })}
          </p>
        ) : null}
        <Action
          variant="secondary"
          size="sm"
          disabled={busy}
          loading={reloading}
          onPress={() => void reload()}
        >
          {t('roles.replaceDraft')}
        </Action>
      </>
    ) : null;
  return (
    <Section
      title={t(nameOnly ? 'roles.editName' : role ? 'roles.edit' : 'roles.create')}
      description={t(nameOnly ? 'roles.renameDescription' : 'roles.impact')}
    >
      <FoundationForm
        form={form}
        onSubmit={(values) => {
          if (!allowed || busy || stale || reloadRequest.current) return;
          committed.current = false;
          setFailure(null);
          setReloaded(false);
          setConfirmation(values);
          setReviewAttempt((attempt) => attempt + 1);
        }}
        className="grid gap-5 p-5"
      >
        {!allowed ? (
          <p className="text-sm text-ink-muted">
            {t(baseline?.protected ? 'roles.protected' : 'identityProduct.readonly')}
          </p>
        ) : null}
        <IdentityMutationError error={failure} recovery={recovery} />
        {reloaded ? (
          <p role="status" className="text-sm text-ink-muted">
            {t('roles.draftReplaced')}
          </p>
        ) : null}
        <FoundationControlledField form={form} name="name">
          {(field) => (
            <TextField
              label={t('roles.name')}
              name={field.name}
              value={field.value}
              onBlur={field.onBlur}
              ref={(instance) => {
                field.ref(instance);
              }}
              disabled={!allowed || busy}
              onChange={(event) => field.onChange(event.target.value)}
              {...(form.hasError('name') ? { error: t('identityProduct.invalidName') } : {})}
            />
          )}
        </FoundationControlledField>
        {!nameOnly && (
          <FoundationControlledField form={form} name="permissions">
            {(field) => (
              <fieldset className="grid gap-4">
                <legend className="mb-3 text-sm font-semibold">{t('roles.permissions')}</legend>
                {['users', 'roles', 'account', 'audit', 'settings'].map((resource) => (
                  <div key={resource} className="grid gap-3">
                    <p className="text-sm font-semibold text-ink-muted">
                      {t(`management.resources.${resource}`)}
                    </p>
                    <div data-reveal-items className="grid gap-3 sm:grid-cols-2">
                      {permissionCodes
                        .filter((permission) => permission.startsWith(`${resource}.`))
                        .map((permission) => (
                          <CheckboxField
                            key={permission}
                            label={t(`management.permissions.${permission}`)}
                            checked={field.value.includes(permission)}
                            disabled={
                              !allowed ||
                              busy ||
                              (!access.permissions.includes(permission) &&
                                !field.value.includes(permission))
                            }
                            onCheckedChange={(checked) =>
                              field.onChange(
                                checked
                                  ? [...field.value, permission]
                                  : field.value.filter((value) => value !== permission),
                              )
                            }
                          />
                        ))}
                    </div>
                  </div>
                ))}
              </fieldset>
            )}
          </FoundationControlledField>
        )}
        <FormActions
          primary={
            <Action type="submit" disabled={!allowed || busy || stale || !form.isDirty}>
              {t('identityProduct.save')}
            </Action>
          }
          secondary={
            <Action
              variant="quiet"
              disabled={busy || stale}
              onPress={() => {
                if (stale || reloadRequest.current) return;
                form.reset(defaults);
                setFailure(null);
                setReloaded(false);
              }}
            >
              {t('identityProduct.reset')}
            </Action>
          }
        />
      </FoundationForm>
      <ConfirmDialog
        key={reviewAttempt}
        triggerLabel={t('identityProduct.save')}
        title={t(nameOnly ? 'roles.editName' : 'roles.confirm')}
        description={t(nameOnly ? 'roles.renameDescription' : 'roles.impact')}
        impact={
          nameOnly ? (
            <div className="grid gap-3">
              <p>{confirmation?.name}</p>
              {recovery}
            </div>
          ) : (
            <div className="grid gap-3">
              <p>
                {confirmation?.name} ·{' '}
                {t('roles.permissionCount', {
                  count: confirmation?.permissions.length ?? 0,
                  value: formatNumber(locale, confirmation?.permissions.length ?? 0),
                })}
              </p>
              <p>
                {members === null
                  ? t('roles.membersDenied')
                  : t('roles.affectedMembers', {
                      count: members,
                      value: formatNumber(locale, members),
                    })}
              </p>
              <p>
                {t('roles.addedPermissions')}:{' '}
                {added.length
                  ? added.map((permission) => t(`management.permissions.${permission}`)).join(' / ')
                  : t('roles.noChanges')}
              </p>
              <p>
                {t('roles.removedPermissions')}:{' '}
                {removed.length
                  ? removed
                      .map((permission) => t(`management.permissions.${permission}`))
                      .join(' / ')
                  : t('roles.noChanges')}
              </p>
              {recovery}
            </div>
          )
        }
        cancelLabel={t('identityProduct.cancel')}
        confirmLabel={t('identityProduct.save')}
        failureMessage={
          failure ? t(`identityProduct.errors.${failure.code}`) : t('identityProduct.unknown')
        }
        isOpen={confirmation !== null}
        onOpenChange={(open) => {
          if (!open) {
            reloadRequest.current?.abort();
            setConfirmation(null);
          }
        }}
        confirmDisabled={!allowed || busy || stale}
        onConfirm={save}
      />
    </Section>
  );
}
export function RoleEditorPage({ id }: Readonly<{ id?: string }>) {
  const { t } = useFrontendTranslation();
  const port = useIdentityPort();
  const nameOnly = port.mode === 'backend' && id !== undefined;
  const result = useIdentityQuery(`roles.editor:${id ?? 'create'}`, async (service) => {
    const { identifierSchema } = await import('../../../src/identity/model');
    const access = await service.access();
    if (!access.permissions.includes(id === undefined ? 'roles.create' : 'roles.update'))
      throw new IdentityError('forbidden');
    if (id !== undefined && !identifierSchema.safeParse(id).success)
      throw new IdentityError('not-found');
    const role = id === undefined ? undefined : await service.readRole(id);
    const members =
      role && !nameOnly && access.permissions.includes('users.read')
        ? (await service.list({ ...defaultUserQuery, roleId: role.id, pageSize: 10 })).total
        : role
          ? null
          : 0;
    return { access, role, members };
  });
  return (
    <Page>
      <PageHeader
        title={t(nameOnly ? 'roles.editName' : id === undefined ? 'roles.create' : 'roles.edit')}
        description={t(nameOnly ? 'roles.renameDescription' : 'roles.impact')}
        actions={<RouteLink target={route('roles')}>{t('roles.back')}</RouteLink>}
      />
      <IdentityModeNotice mode={port.mode} />
      {result.error || !result.data ? (
        <IdentityQueryState error={result.error} retry={result.reload} />
      ) : (
        <RoleForm
          key={id ?? 'create'}
          access={result.data.access}
          members={result.data.members}
          nameOnly={nameOnly}
          {...(result.data.role ? { role: result.data.role } : {})}
        />
      )}
    </Page>
  );
}
