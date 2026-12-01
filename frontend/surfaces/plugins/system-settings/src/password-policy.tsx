'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  FoundationControlledField,
  FoundationForm,
  useFoundationForm,
} from '@neocloud/form-foundation';
import { useFrontendTranslation } from '@neocloud/i18n';
import { useRegisterDirtySource } from '@neocloud/plugin-framework/leave-confirm';
import { Section } from '@neocloud/surface-foundation/layout';
import { Action } from '@neocloud/ui-adapter/action';
import { useFeedback } from '@neocloud/ui-adapter/feedback-context';
import { SwitchField, TextField } from '@neocloud/ui-adapter/form-field';
import {
  useAdministration,
  type AdministrationPort,
  type PasswordPolicy,
} from '../../../src/administration';
import { IdentityError } from '../../../src/identity/errors';
import { IdentityMutationError, IdentityQueryState } from '../../../src/identity/query-state';
import { useIdentityQueryWithSnapshot } from '../../../src/identity/use-query';

type Values = Pick<PasswordPolicy, 'requireComplexity'> & { minLength: string; maxLength: string };
type PolicyOperation = { kind: 'save' } | { kind: 'reload'; request: AbortController };

function formValues(value: PasswordPolicy): Values {
  return {
    minLength: String(value.minLength),
    maxLength: String(value.maxLength),
    requireComplexity: value.requireComplexity,
  };
}

function policyError(failure: unknown) {
  return failure instanceof IdentityError ? failure : new IdentityError('unavailable');
}

function accessLost(error: IdentityError) {
  return error.code === 'unauthenticated' || error.code === 'forbidden';
}

export function PasswordPolicySection() {
  const port = useAdministration()?.passwordPolicy;
  const [attempt, setAttempt] = useState(0);
  return port ? (
    <PasswordPolicyLoader
      key={attempt}
      port={port}
      retry={() => setAttempt((previous) => previous + 1)}
    />
  ) : null;
}

function PasswordPolicyLoader({
  port,
  retry,
}: Readonly<{ port: AdministrationPort['passwordPolicy']; retry: () => void }>) {
  const { t } = useFrontendTranslation();
  const [accessError, setAccessError] = useState<IdentityError | null>(null);
  const query = useIdentityQueryWithSnapshot('instance-password-policy', async () => {
    try {
      return await port.read();
    } catch (error) {
      if (error instanceof IdentityError && error.code === 'forbidden') return null;
      throw error;
    }
  });
  const error = accessError ?? query.error;
  const current = query.data ?? query.retained;
  if (!current && !error) return null;
  return (
    <Section
      title={t('systemSettings.password.title')}
      description={t('systemSettings.password.description')}
    >
      {current && !accessError ? (
        <PasswordPolicyFields
          observed={current}
          port={port}
          checkingAccess={query.loading || query.retained !== null}
          refreshError={query.error}
          retryRefresh={query.reload}
          onAccessLost={setAccessError}
        />
      ) : (
        <IdentityQueryState error={error} retry={accessError ? retry : query.reload} />
      )}
    </Section>
  );
}

function PasswordPolicyFields({
  observed,
  port,
  checkingAccess,
  refreshError,
  retryRefresh,
  onAccessLost,
}: Readonly<{
  observed: PasswordPolicy;
  port: AdministrationPort['passwordPolicy'];
  checkingAccess: boolean;
  refreshError: IdentityError | null;
  retryRefresh: () => void;
  onAccessLost: (error: IdentityError) => void;
}>) {
  const { t } = useFrontendTranslation();
  const { notify } = useFeedback();
  const [baseline, setBaseline] = useState(observed);
  const [pending, setPending] = useState<PolicyOperation['kind']>();
  const [error, setError] = useState<IdentityError | null>(null);
  const [reloadFailure, setReloadFailure] = useState<'reloadFailed' | 'revisionStillStale'>();
  const operation = useRef<PolicyOperation | null>(null);
  const observedVersion = useRef(observed.version);
  useLayoutEffect(() => {
    observedVersion.current = observed.version;
  }, [observed.version]);
  useLayoutEffect(() => {
    return () => {
      const active = operation.current;
      operation.current = null;
      if (active?.kind === 'reload') active.request.abort();
    };
  }, [port]);
  const busy = pending !== undefined || checkingAccess;
  const stale = error?.code === 'conflict' || observed.version > baseline.version;
  const feedback =
    stale && error?.code !== 'conflict' ? new IdentityError('conflict', 'stale-version') : error;
  const mutationGate = useRef<{ baseline: PasswordPolicy; port: typeof port } | null>(null);
  useLayoutEffect(() => {
    mutationGate.current = stale || checkingAccess ? null : { baseline, port };
    return () => {
      mutationGate.current = null;
    };
  }, [baseline, checkingAccess, port, stale]);
  const form = useFoundationForm<Values>({
    defaultValues: formValues(baseline),
    schema: () =>
      import('./password-policy-schema').then((module) => module.passwordPolicyFormSchema),
  });
  useRegisterDirtySource({
    pageId: 'system-settings.password-policy',
    message: () => t('identityProduct.unsaved'),
    isDirty: () => form.isDirty,
    isSubmitting: () => pending !== undefined,
  });
  async function persist(save: () => Promise<PasswordPolicy>) {
    const gate = mutationGate.current;
    if (gate?.baseline !== baseline || gate.port !== port || operation.current) return;
    const active = { kind: 'save' } as const;
    operation.current = active;
    setPending(active.kind);
    setError(null);
    try {
      const saved = await save();
      if (operation.current !== active) return;
      setBaseline(saved);
      form.reset(formValues(saved));
      notify({ title: t('systemSettings.password.saved'), tone: 'success' });
    } catch (failure) {
      if (operation.current !== active) return;
      const issue = policyError(failure);
      if (accessLost(issue)) onAccessLost(issue);
      else setError(issue);
    } finally {
      if (operation.current === active) {
        operation.current = null;
        setPending(undefined);
      }
    }
  }
  async function reloadLatest() {
    if (!stale || checkingAccess || operation.current) return;
    const active = { kind: 'reload', request: new AbortController() } as const;
    operation.current = active;
    setPending(active.kind);
    setReloadFailure(undefined);
    try {
      const latest = await port.read(active.request.signal);
      if (operation.current !== active) return;
      if (latest.version <= baseline.version || latest.version < observedVersion.current) {
        setReloadFailure('revisionStillStale');
        return;
      }
      setBaseline(latest);
      form.reset(formValues(latest));
      setError(null);
      notify({ title: t('systemSettings.password.draftReplaced'), tone: 'success' });
    } catch (failure) {
      if (operation.current !== active) return;
      const issue = policyError(failure);
      if (accessLost(issue)) onAccessLost(issue);
      else setReloadFailure('reloadFailed');
    } finally {
      if (operation.current === active) {
        operation.current = null;
        setPending(undefined);
      }
    }
  }
  function cancelReload() {
    const active = operation.current;
    if (active?.kind !== 'reload') return;
    operation.current = null;
    active.request.abort();
    setPending(undefined);
  }
  return (
    <FoundationForm
      form={form}
      className="grid gap-5 p-5 sm:p-6"
      onSubmit={(value) =>
        persist(() =>
          port.update({
            minLength: Number(value.minLength),
            maxLength: Number(value.maxLength),
            requireComplexity: value.requireComplexity,
            version: baseline.version,
          }),
        )
      }
    >
      {refreshError ? (
        <IdentityMutationError
          error={refreshError}
          recovery={
            <Action variant="secondary" size="sm" onPress={retryRefresh}>
              {t('identityProduct.retry')}
            </Action>
          }
        />
      ) : null}
      <p className="text-sm text-ink-muted">
        {t(
          baseline.overridden
            ? 'systemSettings.password.override'
            : 'systemSettings.password.configured',
        )}
      </p>
      <IdentityMutationError
        error={feedback}
        recovery={
          stale ? (
            <>
              {reloadFailure ? <p>{t('systemSettings.password.' + reloadFailure)}</p> : null}
              <div className="flex flex-wrap gap-2">
                <Action
                  variant="secondary"
                  disabled={busy}
                  loading={pending === 'reload'}
                  onPress={() => void reloadLatest()}
                >
                  {t('systemSettings.password.replaceDraft')}
                </Action>
                {pending === 'reload' ? (
                  <Action variant="quiet" onPress={cancelReload}>
                    {t('systemSettings.password.cancelReload')}
                  </Action>
                ) : null}
              </div>
            </>
          ) : null
        }
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t('systemSettings.password.minimum')}
          inputMode="numeric"
          disabled={busy}
          {...form.registerField('minLength')}
          {...(form.hasError('minLength')
            ? { error: t('systemSettings.password.lengthError') }
            : {})}
        />
        <TextField
          label={t('systemSettings.password.maximum')}
          inputMode="numeric"
          disabled={busy}
          {...form.registerField('maxLength')}
          {...(form.hasError('maxLength')
            ? { error: t('systemSettings.password.lengthError') }
            : {})}
        />
      </div>
      <FoundationControlledField form={form} name="requireComplexity">
        {(field) => (
          <SwitchField
            label={t('systemSettings.password.complexity')}
            description={t('systemSettings.password.complexityDescription')}
            checked={field.value}
            onCheckedChange={field.onChange}
            disabled={busy}
          />
        )}
      </FoundationControlledField>
      <div className="flex flex-wrap gap-2">
        <Action type="submit" disabled={busy || stale || !form.isDirty} loading={form.isSubmitting}>
          {t('systemSettings.password.save')}
        </Action>
        {baseline.overridden ? (
          <Action
            variant="secondary"
            disabled={busy || stale}
            onPress={() => {
              void persist(() => port.reset(baseline.version));
            }}
          >
            {t('systemSettings.password.restore')}
          </Action>
        ) : null}
      </div>
    </FoundationForm>
  );
}
