'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  FoundationControlledField,
  FoundationForm,
  useFoundationForm,
} from '@neocloud/form-foundation';
import { useFrontendTranslation } from '@neocloud/i18n';
import { useRegisterDirtySource } from '@neocloud/plugin-framework/leave-confirm';
import { Page, PageHeader, Section } from '@neocloud/surface-foundation/layout';
import { FormActions } from '@neocloud/surface-foundation/form-actions';
import { Action } from '@neocloud/ui-adapter/action';
import { TextAreaField, TextField } from '@neocloud/ui-adapter/form-field';
import { useFeedback } from '@neocloud/ui-adapter/feedback-context';
import { useIdentityPort, useProductAccess } from '@neocloud/surface/identity/runtime';
import {
  siteProfileSchema,
  SiteProfileError,
  type SiteProfile,
  type SiteProfileManagement,
} from '../../../src/administration/site-profile';
import { SiteLogo, useSiteProfile } from '../../../src/administration/site-profile-runtime';
import { SettingsSections } from './settings-sections';
import { SiteAddressesFields } from './site-addresses-fields';

const logoFields = ['lightLogo', 'darkLogo'] as const;
const linkFields = ['termsUrl', 'privacyUrl'] as const;
type SiteProfileAdmin = NonNullable<ReturnType<typeof useSiteProfile>['admin']>;

function profileDraft(profile: SiteProfile): SiteProfile {
  return { ...profile, siteAddresses: profile.siteAddresses ?? { primary: '', alternatives: [] } };
}

function ProfileForm({
  saved,
  admin,
  canWrite,
  checkingAccess,
  adopt,
  readDenied,
}: Readonly<{
  saved: SiteProfileManagement;
  admin: SiteProfileAdmin;
  canWrite: boolean;
  checkingAccess: boolean;
  adopt: (value: SiteProfileManagement) => void;
  readDenied: () => void;
}>) {
  const { t } = useFrontendTranslation();
  const { notify } = useFeedback();
  const [failure, setFailure] = useState<SiteProfileError['code']>();
  const [reloadFailure, setReloadFailure] = useState<'reloadFailed' | 'revisionStillStale'>();
  const [pendingRead, setPendingRead] = useState<AbortController | null>(null);
  const lifetime = useRef<{ read: AbortController | null } | null>(null);
  const [preview, setPreview] = useState<Partial<Pick<SiteProfile, 'lightLogo' | 'darkLogo'>>>({});
  useLayoutEffect(() => {
    const scope: { read: AbortController | null } = { read: null };
    lifetime.current = scope;
    return () => {
      lifetime.current = null;
      scope.read?.abort();
    };
  }, [admin, canWrite]);
  const stale = failure === 'conflict';
  const reloading = canWrite && pendingRead !== null && !pendingRead.signal.aborted;
  const form = useFoundationForm({
    schema: siteProfileSchema,
    defaultValues: profileDraft(saved.profile),
  });
  useRegisterDirtySource({
    pageId: 'system-settings.site',
    message: () => t('identityProduct.unsaved'),
    isDirty: () => form.isDirty,
    isSubmitting: () => form.isSubmitting || reloading,
  });
  const label = (key: string) => t('systemSettings.site.' + key);
  const disabled = !canWrite || checkingAccess || form.isSubmitting || reloading;
  const blockMutation = disabled || stale;
  const invalid = (key: keyof SiteProfile) =>
    form.hasError(key) ? { error: label('invalid') } : {};
  function adoptProfile(value: SiteProfileManagement) {
    adopt(value);
    setPreview({});
    form.reset(profileDraft(value.profile));
    setFailure(undefined);
  }
  async function save(profile: SiteProfile) {
    const scope = lifetime.current;
    if (!canWrite || checkingAccess || stale || !scope || scope.read) return;
    setFailure(undefined);
    try {
      const result = await admin.save({ revision: saved.revision, profile });
      if (lifetime.current !== scope) return;
      adoptProfile(result);
      notify({ title: label('saved'), tone: 'success' });
    } catch (error) {
      if (lifetime.current === scope)
        setFailure(error instanceof SiteProfileError ? error.code : 'unavailable');
    }
  }
  async function reload() {
    const scope = lifetime.current;
    if (disabled || !stale || !scope || scope.read) return;
    const request = new AbortController();
    scope.read = request;
    setPendingRead(request);
    setReloadFailure(undefined);
    try {
      const latest = await admin.read(request.signal);
      if (request.signal.aborted || lifetime.current !== scope) return;
      if (latest.revision <= saved.revision) {
        setReloadFailure('revisionStillStale');
        return;
      }
      adoptProfile(latest);
      notify({ title: label('draftReplaced'), tone: 'success' });
    } catch (error) {
      if (request.signal.aborted || lifetime.current !== scope) return;
      if (error instanceof SiteProfileError && error.code === 'forbidden') readDenied();
      else setReloadFailure('reloadFailed');
    } finally {
      if (lifetime.current === scope && scope.read === request) {
        scope.read = null;
        setPendingRead(null);
      }
    }
  }
  function cancelReload() {
    const scope = lifetime.current;
    if (!scope?.read) return;
    scope.read.abort();
    scope.read = null;
    setPendingRead(null);
  }
  function reset() {
    if (blockMutation || lifetime.current?.read) return;
    form.reset(profileDraft(saved.profile));
    setPreview({});
    setFailure(undefined);
  }
  return (
    <FoundationForm form={form} onSubmit={save} className="min-w-0 space-y-4">
      {!canWrite ? <p className="text-sm text-ink-muted">{label('readonly')}</p> : null}
      {failure ? (
        <div className="grid gap-2">
          <p className="text-sm text-danger" role="alert">
            {label(failure)}
          </p>
          {stale && reloadFailure ? (
            <p className="text-sm text-danger" role="alert">
              {label(reloadFailure)}
            </p>
          ) : null}
          {stale && canWrite ? (
            <div className="flex flex-wrap items-center gap-3">
              <Action
                variant="secondary"
                disabled={disabled}
                loading={reloading}
                onPress={() => void reload()}
              >
                {label('replaceDraft')}
              </Action>
              {reloading ? (
                <Action variant="quiet" onPress={cancelReload}>
                  {label('cancelReload')}
                </Action>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      <Section
        title={label('basic')}
        description={label('publicHint')}
        appearance="outlined"
        contentInset
      >
        <div className="grid min-w-0 max-w-2xl gap-4">
          <TextField
            label={label('name')}
            disabled={disabled}
            {...invalid('name')}
            {...form.registerField('name')}
          />
          <TextAreaField
            label={label('description')}
            disabled={disabled}
            {...invalid('description')}
            {...form.registerField('description')}
          />
        </div>
      </Section>
      <FoundationControlledField form={form} name="siteAddresses">
        {(field) => (
          <SiteAddressesFields
            value={field.value}
            onChange={field.onChange}
            allowed={saved.publicationOrigins ?? []}
            disabled={disabled}
            invalid={form.hasError('siteAddresses')}
          />
        )}
      </FoundationControlledField>
      <Section
        title={label('icons')}
        description={label('urlHint')}
        appearance="outlined"
        contentInset
      >
        <div className="grid min-w-0 max-w-2xl gap-4">
          {logoFields.map((name) => (
            <FoundationControlledField key={name} form={form} name={name}>
              {(field) => {
                const candidate = siteProfileSchema.shape[name].safeParse(field.value);
                const src = preview[name] ?? saved.profile[name];
                return (
                  <div className="grid min-w-0 gap-2">
                    <TextField
                      label={label(name)}
                      disabled={disabled}
                      value={field.value}
                      onChange={(event) => field.onChange(event.target.value)}
                      {...invalid(name)}
                    />
                    <div className="flex flex-wrap items-center gap-3">
                      <span
                        className={`grid size-12 place-items-center rounded-control border border-border ${name === 'darkLogo' ? 'bg-ink text-surface' : 'bg-surface text-ink'}`}
                      >
                        <SiteLogo
                          key={src}
                          src={src}
                          className="size-8"
                          fallback={<span aria-hidden="true">C</span>}
                        />
                      </span>
                      <Action
                        size="sm"
                        variant="secondary"
                        disabled={disabled || !candidate.success || src === field.value}
                        onPress={() => setPreview((value) => ({ ...value, [name]: field.value }))}
                      >
                        {label(name === 'darkLogo' ? 'previewDark' : 'previewLight')}
                      </Action>
                    </div>
                  </div>
                );
              }}
            </FoundationControlledField>
          ))}
          <TextField
            label={label('icon')}
            disabled={disabled}
            {...invalid('icon')}
            {...form.registerField('icon')}
          />
        </div>
      </Section>
      <Section
        title={label('legal')}
        description={label('legalHint')}
        appearance="outlined"
        contentInset
      >
        <div className="grid min-w-0 max-w-2xl gap-4">
          {linkFields.map((name) => (
            <TextField
              key={name}
              label={label(name)}
              disabled={disabled}
              {...invalid(name)}
              {...form.registerField(name)}
            />
          ))}
        </div>
      </Section>
      {canWrite ? (
        <FormActions
          secondary={
            <Action variant="quiet" disabled={blockMutation || !form.isDirty} onPress={reset}>
              {t('systemSettings.reset')}
            </Action>
          }
          primary={
            <Action type="submit" disabled={blockMutation || !form.isDirty}>
              {label('save')}
            </Action>
          }
        />
      ) : null}
    </FoundationForm>
  );
}

function AuthorizedSiteProfile({
  admin,
  canWrite,
  checkingAccess,
}: Readonly<{ admin: SiteProfileAdmin; canWrite: boolean; checkingAccess: boolean }>) {
  const { t } = useFrontendTranslation();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<SiteProfileManagement | 'unavailable' | 'forbidden'>();
  function reload() {
    setResult(undefined);
    setAttempt((value) => value + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    void admin.read(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setResult(value);
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setResult(
            error instanceof SiteProfileError && error.code === 'forbidden'
              ? 'forbidden'
              : 'unavailable',
          );
      },
    );
    return () => controller.abort();
  }, [admin, attempt]);
  if (typeof result === 'string')
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert">{t('systemSettings.site.' + result)}</p>
        <Action variant="secondary" onPress={reload}>
          {t('systemSettings.site.reload')}
        </Action>
      </div>
    );
  if (!result) return <p role="status">{t('administration.loading')}</p>;
  return (
    <ProfileForm
      saved={result}
      admin={admin}
      canWrite={canWrite}
      checkingAccess={checkingAccess}
      adopt={setResult}
      readDenied={() => setResult('forbidden')}
    />
  );
}

function SiteProfileAccess({
  accountId,
  admin,
  access,
}: Readonly<{
  accountId: string;
  admin: SiteProfileAdmin;
  access: ReturnType<typeof useProductAccess>;
}>) {
  const { t } = useFrontendTranslation();
  const label = (key: string) => t('systemSettings.site.' + key);
  const failure = access.error?.code ?? '';
  const denied = ['unauthenticated', 'forbidden', 'not-found'].includes(failure);
  const retryable = ['network', 'timeout', 'unavailable', 'persistence'].includes(failure);
  const checking = access.loading || retryable;
  const current =
    access.data?.user.id === accountId && access.data.permissions.includes('settings.read')
      ? access.data.permissions.includes('settings.update')
        ? 'write'
        : 'read'
      : null;
  // 上次确认的权限只用于保留当前账号表单，复查期间始终暂停修改。
  const [lastPermission, setLastPermission] = useState(current);
  if (!checking && lastPermission !== current) setLastPermission(current);
  const permission = checking ? lastPermission : current;

  return (
    <>
      {access.error && !denied ? (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert">{label(permission ? 'accessDraftRetained' : 'accessUnavailable')}</p>
          <Action variant="secondary" onPress={access.reload}>
            {t('identityProduct.retry')}
          </Action>
        </div>
      ) : access.loading ? (
        <p role="status">{permission ? label('checkingAccess') : t('administration.loading')}</p>
      ) : !permission ? (
        <p role="alert">{label('forbidden')}</p>
      ) : null}
      {permission ? (
        <AuthorizedSiteProfile
          admin={admin}
          canWrite={permission === 'write'}
          checkingAccess={checking}
        />
      ) : null}
    </>
  );
}

export function SiteProfilePage() {
  const { t } = useFrontendTranslation();
  const { admin } = useSiteProfile();
  const access = useProductAccess();
  const accountId = useIdentityPort().currentUserId();
  const label = (key: string) => t('systemSettings.site.' + key);
  return (
    <Page>
      <PageHeader title={label('page')} description={label('intro')} />
      <SettingsSections active="site" />
      {admin && accountId ? (
        <SiteProfileAccess key={accountId} accountId={accountId} admin={admin} access={access} />
      ) : (
        <p role="status">{label(admin ? 'forbidden' : 'unavailable')}</p>
      )}
    </Page>
  );
}
