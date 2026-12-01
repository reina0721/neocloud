'use client';
import { useEffect, useRef, useState } from 'react';
import {
  FoundationForm,
  FoundationControlledField,
  useFoundationForm,
} from '@neocloud/form-foundation';
import { useFrontendTranslation } from '@neocloud/i18n';
import { useRegisterDirtySource } from '@neocloud/plugin-framework/leave-confirm';
import { usePreferencesPort } from '@neocloud/plugin-framework/preferences';
import { route, usePluginNavigation } from '@neocloud/plugin-framework/plugin';
import type { Preferences } from '@neocloud/surface/preferences-model';
import { Section } from '@neocloud/surface-foundation/layout';
import { FormActions } from '@neocloud/surface-foundation/form-actions';
import { Action } from '@neocloud/ui-adapter/action';
import {
  TextField,
  CheckboxField,
  SelectField,
  PasswordField,
} from '@neocloud/ui-adapter/form-field';
import { useFeedback } from '@neocloud/ui-adapter/feedback-context';
import type { CreateUserInput, DirectoryUser, DirectoryRole, IdentityAccess } from './model';
import { IdentityError } from './errors';
import { useIdentityPort } from './context';
import { IdentityMutationError } from './query-state';

export function UserForm({
  mode,
  user,
  roles,
  access,
  presentation = 'section',
  saveLabel,
  onSaved,
}: Readonly<{
  mode: 'create' | 'edit' | 'profile';
  user?: DirectoryUser;
  roles: readonly DirectoryRole[];
  access: IdentityAccess;
  presentation?: 'section' | 'embedded';
  saveLabel?: string;
  onSaved?: (user: DirectoryUser) => void;
}>) {
  const port = useIdentityPort();
  const { t } = useFrontendTranslation();
  const { navigate } = usePluginNavigation();
  const { notify } = useFeedback();
  const preferences = usePreferencesPort<Preferences>();
  const [baseline, setBaseline] = useState(user);
  const [failure, setFailure] = useState<IdentityError | null>(null);
  const [reloadFailure, setReloadFailure] = useState<IdentityError | null>(null);
  const [reloading, setReloading] = useState(false);
  const [reloaded, setReloaded] = useState(false);
  const reloadRequest = useRef<AbortController>(null);
  const committed = useRef(false);
  useEffect(() => () => reloadRequest.current?.abort(), [port]);
  const valuesFor = (record?: DirectoryUser): CreateUserInput => ({
    name: record?.name ?? '',
    email: record?.email ?? '',
    password: '',
    status: record?.status ?? 'active',
    roleIds: record?.roleIds ?? (port.mode === 'mock' ? ['viewer'] : []),
  });
  const [defaults] = useState(() => valuesFor(user));
  const allowed = access.permissions.includes(
    mode === 'create' ? 'users.create' : mode === 'profile' ? 'account.update' : 'users.update',
  );
  const existingUsername =
    mode !== 'create' && baseline && !baseline.email.includes('@') ? baseline.email : undefined;
  const form = useFoundationForm<CreateUserInput>({
    schema: async () =>
      mode === 'create'
        ? (await import('./model')).createUserSchema
        : (await import('./form-schema')).createProfileEditorSchema(existingUsername),
    defaultValues: defaults,
    interaction: allowed ? 'editable' : 'readonly',
    focusFirstError: preferences.getSnapshot().actionPreferences.focusFirstError,
  });
  const pageId =
    mode === 'profile'
      ? 'account'
      : mode === 'create'
        ? 'users.create'
        : `users.edit:${user?.id ?? ''}`;
  useRegisterDirtySource({
    pageId,
    message: () => t('identityProduct.unsaved'),
    isDirty: () => form.isDirty && !committed.current,
    isSubmitting: () => form.isSubmitting || reloading,
  });
  const busy = form.isSubmitting || reloading;
  const stale = failure?.reason === 'stale-version';
  const roleLabel = (role: DirectoryRole) =>
    ['administrator', 'operator', 'viewer'].includes(role.id)
      ? t(`identityProduct.roleNames.${role.id}`)
      : role.name;
  const change = () => {
    committed.current = false;
  };
  async function reload() {
    if (!baseline || !stale || !allowed || busy || reloadRequest.current) return;
    const controller = new AbortController();
    reloadRequest.current = controller;
    setReloading(true);
    setReloadFailure(null);
    try {
      const latest =
        mode === 'profile'
          ? await port.me(controller.signal)
          : await port.read(baseline.id, controller.signal);
      if (controller.signal.aborted) return;
      if (latest.id !== baseline.id || latest.version <= baseline.version)
        throw new IdentityError('protocol');
      setBaseline(latest);
      form.reset(valuesFor(latest));
      committed.current = false;
      setFailure(null);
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
  async function submit(values: CreateUserInput) {
    if (!allowed || stale || reloadRequest.current) return;
    setFailure(null);
    setReloaded(false);
    try {
      const saved =
        mode === 'create'
          ? await port.create(values)
          : baseline
            ? mode === 'profile'
              ? await port.updateMe({
                  name: values.name,
                  email: values.email,
                  version: baseline.version,
                })
              : await port.update(baseline.id, {
                  name: values.name,
                  email: values.email,
                  version: baseline.version,
                })
            : null;
      if (!saved) throw new IdentityError('not-found');
      committed.current = true;
      setBaseline(saved);
      form.reset(valuesFor(saved));
      const title = t(
        mode === 'profile' ? 'identityProduct.profileSaved' : 'identityProduct.userSaved',
      );
      notify({ title, tone: 'success' });
      if (mode === 'create') navigate(route('users.detail', {}, { query: { id: saved.id } }));
      onSaved?.(saved);
    } catch (error) {
      setFailure(error instanceof IdentityError ? error : new IdentityError('unavailable'));
    }
  }
  const emailError = failure?.fields.some((issue) => issue.field === 'email')
    ? t('identityProduct.reasons.duplicate-email')
    : form.hasError('email')
      ? t(
          existingUsername
            ? 'identityProduct.existingUsernameHint'
            : 'identityProduct.invalidEmail',
        )
      : undefined;
  const resetAction = (
    <Action
      variant="quiet"
      disabled={busy || stale}
      onPress={() => {
        if (stale || reloadRequest.current) return;
        form.reset(valuesFor(baseline));
        change();
        setFailure(null);
        setReloaded(false);
      }}
    >
      {t('identityProduct.reset')}
    </Action>
  );
  const saveAction = (
    <Action type="submit" disabled={busy || stale || !allowed} loading={form.isSubmitting}>
      {saveLabel ?? t('identityProduct.save')}
    </Action>
  );
  const content = (
    <FoundationForm
      form={form}
      onSubmit={submit}
      className={presentation === 'embedded' ? 'grid gap-5' : 'grid gap-5 p-5'}
    >
      {!allowed ? <p className="text-sm text-ink-muted">{t('identityProduct.readonly')}</p> : null}
      <IdentityMutationError
        error={failure}
        recovery={
          stale && allowed ? (
            <>
              {reloadFailure ? (
                <>
                  <p>
                    {t('identityProduct.profileReloadFailed', {
                      error: t(`identityProduct.errors.${reloadFailure.code}`),
                    })}
                  </p>
                  {reloadFailure.requestId ? (
                    <p className="break-words">
                      {t('identityProduct.requestId', { id: reloadFailure.requestId })}
                    </p>
                  ) : null}
                </>
              ) : null}
              <Action
                variant="secondary"
                size="sm"
                disabled={busy}
                loading={reloading}
                onPress={() => void reload()}
              >
                {t('identityProduct.replaceProfileDraft')}
              </Action>
            </>
          ) : null
        }
      />
      {reloaded ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('identityProduct.profileDraftReplaced')}
        </p>
      ) : null}
      <div data-reveal-items className="grid gap-5 md:grid-cols-2">
        <FoundationControlledField form={form} name="name">
          {(field) => (
            <TextField
              label={t('identityProduct.name')}
              name={field.name}
              value={field.value}
              onBlur={field.onBlur}
              ref={(instance) => {
                field.ref(instance);
              }}
              disabled={busy || !allowed}
              {...(form.hasError('name') ? { error: t('identityProduct.invalidAccountName') } : {})}
              onChange={(event) => {
                change();
                field.onChange(event.target.value);
              }}
            />
          )}
        </FoundationControlledField>
        <FoundationControlledField form={form} name="email">
          {(field) => (
            <TextField
              label={t(
                existingUsername ? 'identityProduct.loginIdentifier' : 'identityProduct.email',
              )}
              name={field.name}
              purpose={existingUsername ? 'text' : 'email'}
              value={field.value}
              onBlur={field.onBlur}
              ref={(instance) => {
                field.ref(instance);
              }}
              disabled={busy || !allowed}
              {...(emailError
                ? { error: emailError }
                : existingUsername
                  ? { hint: t('identityProduct.existingUsernameHint') }
                  : {})}
              onChange={(event) => {
                change();
                field.onChange(event.target.value);
              }}
            />
          )}
        </FoundationControlledField>
      </div>
      {mode === 'create' ? (
        <>
          <FoundationControlledField form={form} name="password">
            {(field) => (
              <PasswordField
                label={t('identityProduct.password')}
                purpose="new"
                hint={t('identityProduct.passwordHint')}
                showLabel={t('identityProduct.showPassword')}
                hideLabel={t('identityProduct.hidePassword')}
                name={field.name}
                value={field.value}
                onBlur={field.onBlur}
                ref={(instance) => {
                  field.ref(instance);
                }}
                disabled={busy || !allowed}
                {...(form.hasError('password')
                  ? { error: t('identityProduct.invalidPassword') }
                  : {})}
                onChange={(event) => {
                  change();
                  field.onChange(event.target.value);
                }}
              />
            )}
          </FoundationControlledField>
          <FoundationControlledField form={form} name="status">
            {(field) => (
              <SelectField
                label={t('identityProduct.status')}
                value={field.value}
                options={[
                  { value: 'active', label: t('identityProduct.active') },
                  { value: 'disabled', label: t('identityProduct.disabled') },
                ]}
                disabled={busy || !allowed || !access.permissions.includes('users.status')}
                onValueChange={(value) => {
                  if (value === 'active' || value === 'disabled') {
                    change();
                    field.onChange(value);
                  }
                }}
              />
            )}
          </FoundationControlledField>
          <FoundationControlledField form={form} name="roleIds">
            {(field) => (
              <fieldset className="grid gap-3">
                <legend className="mb-3 text-sm font-semibold text-ink">
                  {t('identityProduct.roles')}
                </legend>
                {!access.permissions.includes('users.roles') ? (
                  <p className="text-sm text-ink-muted">{t('identityProduct.roleLimit')}</p>
                ) : null}
                <div data-reveal-items className="grid gap-3 sm:grid-cols-3">
                  {roles.map((role) => (
                    <CheckboxField
                      key={role.id}
                      label={roleLabel(role)}
                      checked={field.value.includes(role.id)}
                      disabled={
                        busy ||
                        !allowed ||
                        (!access.permissions.includes('users.roles') && role.id !== 'viewer')
                      }
                      onCheckedChange={(checked) => {
                        change();
                        field.onChange(
                          checked
                            ? [...field.value, role.id]
                            : field.value.filter((id) => id !== role.id),
                        );
                      }}
                    />
                  ))}
                </div>
                {form.hasError('roleIds') ? (
                  <p role="alert" className="text-sm text-danger">
                    {t('identityProduct.invalidRoles')}
                  </p>
                ) : null}
              </fieldset>
            )}
          </FoundationControlledField>
        </>
      ) : null}
      {presentation === 'embedded' ? (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {resetAction}
          {saveAction}
        </div>
      ) : (
        <FormActions
          summary={
            reloading
              ? t('identityProduct.loading')
              : form.isSubmitting
                ? t('identityProduct.saving')
                : undefined
          }
          secondary={resetAction}
          primary={saveAction}
        />
      )}
    </FoundationForm>
  );
  return presentation === 'embedded' ? (
    content
  ) : (
    <Section
      title={t(
        mode === 'profile'
          ? 'identityProduct.profileTitle'
          : mode === 'create'
            ? 'identityProduct.createTitle'
            : 'identityProduct.editTitle',
      )}
    >
      {content}
    </Section>
  );
}
