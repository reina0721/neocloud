'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { FoundationForm, useFoundationForm } from '@neocloud/form-foundation';
import { Page, PageHeader } from '@neocloud/surface-foundation/layout';
import { TextField, PasswordField } from '@neocloud/ui-adapter/form-field';
import { Action } from '@neocloud/ui-adapter/action';
import { AlertBanner } from '@neocloud/ui-adapter/feedback';
import { useFrontendTranslation } from '@neocloud/i18n';
import { AuthFrame } from './frame';
import { LoginHelp } from './login-help';
import { readAuthConfig } from './config';
import { passwordRuleMessage, readInstancePasswordPolicy } from './password-policy';
import { ApiError, createJsonClient } from '../api/json-client';
import type { SetupPasswordPolicy, SetupValues } from './setup-schema';

type SetupState =
  | { status: 'loading' | 'failed' | 'closed' }
  | { status: 'ready'; apiBaseUrl: string; policy: SetupPasswordPolicy };

type SetupFailure = { message: string; field?: keyof SetupValues };

const setupStatusMessages = {
  uncertain: 'auth.setupOutcomeUnknown',
  failed: 'auth.setupStatusCheckFailed',
  open: 'auth.setupStillOpen',
} as const;

function setupFailure(error: unknown): SetupFailure | 'closed' | 'uncertain' {
  if (!(error instanceof ApiError) || error.code !== 'http') return 'uncertain';

  const payload = error.payload;
  const problem =
    payload && typeof payload === 'object' && 'error' in payload ? payload.error : null;
  const code = problem && typeof problem === 'object' && 'code' in problem ? problem.code : null;
  const reason =
    problem && typeof problem === 'object' && 'reason' in problem ? problem.reason : null;

  if (error.status === 401 && code === 'unauthenticated' && reason === 'invalid-setup-token')
    return { field: 'setupToken', message: 'auth.setupTokenInvalid' };
  if (error.status === 409 && code === 'conflict' && reason === 'setup-closed') return 'closed';
  if (error.status === 422 && code === 'validation') {
    if (reason === 'invalid-password')
      return { field: 'password', message: 'auth.setupPasswordRejected' };
    if (reason === 'invalid-email') return { field: 'email', message: 'auth.emailError' };
    if (reason === 'invalid-name') return { field: 'name', message: 'auth.setupNameError' };
    return { message: 'auth.setupValidation' };
  }
  if (error.status === 403 && code === 'forbidden') return { message: 'auth.setupForbidden' };
  return 'uncertain';
}

export function SetupForm() {
  const { t } = useFrontendTranslation();
  const [state, setState] = useState<SetupState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const config = readAuthConfig();
        if (config.mode !== 'backend') throw new Error('Backend setup requires backend auth');
        const policy = await readInstancePasswordPolicy(config.apiBaseUrl, controller.signal);
        if (!controller.signal.aborted) {
          setState(
            policy.initialized
              ? { status: 'closed' }
              : { status: 'ready', apiBaseUrl: config.apiBaseUrl, policy },
          );
        }
      } catch {
        if (!controller.signal.aborted) setState({ status: 'failed' });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  return (
    <AuthFrame>
      <Page>
        <PageHeader
          title={t('auth.setupTitle')}
          description={state.status === 'ready' ? t('auth.setupDescription') : ''}
        />
        {state.status === 'loading' ? (
          <p role="status" className="text-sm text-ink-muted">
            {t('auth.setupPolicyLoading')}
          </p>
        ) : null}
        {state.status === 'failed' ? (
          <AlertBanner
            tone="danger"
            announcement="urgent"
            title={t('auth.setupPolicyFailure')}
            description={t('auth.setupPolicyRetry')}
            icon={<AlertTriangle aria-hidden="true" />}
            actionLabel={t('auth.retry')}
            onAction={() => {
              setState({ status: 'loading' });
              setAttempt((value) => value + 1);
            }}
          />
        ) : null}
        {state.status === 'closed' ? (
          <div className="space-y-4">
            <p role="status" className="text-sm text-ink-muted">
              {t('auth.setupClosed')}
            </p>
            <Link
              className="font-semibold text-brand underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              href="/login"
            >
              {t('auth.loginLink')}
            </Link>
            <LoginHelp />
          </div>
        ) : null}
        {state.status === 'ready' ? (
          <SetupFields
            apiBaseUrl={state.apiBaseUrl}
            policy={state.policy}
            onSetupClosed={() => setState({ status: 'closed' })}
          />
        ) : null}
      </Page>
    </AuthFrame>
  );
}

function SetupFields({
  apiBaseUrl,
  policy,
  onSetupClosed,
}: Readonly<{
  apiBaseUrl: string;
  policy: SetupPasswordPolicy;
  onSetupClosed: () => void;
}>) {
  const { t } = useFrontendTranslation();
  const [currentPolicy, setCurrentPolicy] = useState(policy);
  const [failure, setFailure] = useState<SetupFailure | null>(null);
  const [recovery, setRecovery] = useState<keyof typeof setupStatusMessages | null>(null);
  const [operation, setOperation] = useState<'submit' | 'check' | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const checking = operation === 'check';
  const mustCheckStatus = recovery === 'uncertain' || recovery === 'failed';
  const form = useFoundationForm<SetupValues>({
    schema: () =>
      import('./setup-schema').then(({ createSetupSchema }) => createSetupSchema(currentPolicy)),
    defaultValues: { name: '', email: '', password: '', setupToken: '' },
  });
  const passwordRule = t(passwordRuleMessage(currentPolicy), {
    minLength: currentPolicy.minLength,
    maxLength: currentPolicy.maxLength,
  });
  function finish(active: AbortController) {
    if (request.current !== active) return;
    request.current = null;
    if (!active.signal.aborted) setOperation(null);
  }
  async function checkStatus() {
    if (!mustCheckStatus || request.current) return;
    const active = new AbortController();
    request.current = active;
    setOperation('check');
    try {
      const current = await readInstancePasswordPolicy(apiBaseUrl, active.signal);
      if (active.signal.aborted) return;
      if (current.initialized) onSetupClosed();
      else {
        setCurrentPolicy(current);
        setRecovery('open');
      }
    } catch {
      if (!active.signal.aborted) setRecovery('failed');
    } finally {
      finish(active);
    }
  }
  async function submit(values: SetupValues) {
    if (mustCheckStatus || request.current) return;
    const active = new AbortController();
    request.current = active;
    setFailure(null);
    setRecovery(null);
    setOperation('submit');
    // JSON 客户端先取 CSRF，只有开始创建请求后才需要确认写入结果。
    let postStarted = false;
    const client = createJsonClient(apiBaseUrl, (input, init) => {
      if (init?.method === 'POST') postStarted = true;
      return fetch(input, init);
    });
    try {
      await client('/auth/setup', { method: 'POST', body: values, signal: active.signal });
      if (!active.signal.aborted) window.location.replace('/home');
    } catch (error) {
      if (active.signal.aborted) return;
      if (!postStarted) {
        setFailure({ message: 'auth.setupPreparationFailed' });
        return;
      }
      const outcome = setupFailure(error);
      if (outcome === 'closed') onSetupClosed();
      else if (outcome === 'uncertain') setRecovery(outcome);
      else setFailure(outcome);
    } finally {
      finish(active);
    }
  }
  const validation = (field: keyof SetupValues, message: string) => {
    if (failure?.field === field) return { error: t(failure.message) };
    return form.hasError(field) ? { error: message } : {};
  };
  const registerField = (field: keyof SetupValues) => {
    const registered = form.registerField(field);
    return {
      ...registered,
      disabled: operation !== null,
      onChange: (event: unknown) => {
        if (failure?.field === field) setFailure(null);
        registered.onChange(event);
      },
    };
  };
  const passwordField = registerField('password');
  const statusBanner = recovery
    ? ({
        tone: checking || recovery === 'open' ? 'info' : 'warning',
        announcement: checking || recovery === 'open' ? 'polite' : 'urgent',
        title: t('auth.setupStatusTitle'),
        description: t(checking ? 'auth.setupStatusChecking' : setupStatusMessages[recovery]),
        icon: <AlertTriangle aria-hidden="true" />,
      } as const)
    : null;

  return (
    <>
      {statusBanner &&
        (mustCheckStatus && !checking ? (
          <AlertBanner
            {...statusBanner}
            actionLabel={t('auth.setupCheckStatus')}
            onAction={() => void checkStatus()}
          />
        ) : (
          <AlertBanner {...statusBanner} />
        ))}
      {failure && !failure.field ? (
        <AlertBanner
          tone="danger"
          announcement="urgent"
          title={t('auth.setupErrorTitle')}
          description={t(failure.message)}
          icon={<AlertTriangle aria-hidden="true" />}
        />
      ) : null}
      <FoundationForm form={form} className="grid gap-5" onSubmit={submit}>
        <TextField
          label={t('auth.name')}
          autoComplete="name"
          {...registerField('name')}
          {...validation('name', t('auth.setupNameError'))}
        />
        <TextField
          label={t('auth.email')}
          purpose="email"
          autoComplete="username"
          {...registerField('email')}
          {...validation('email', t('auth.emailError'))}
        />
        <PasswordField
          label={t('auth.password')}
          purpose="new"
          showLabel={t('auth.showPassword')}
          hideLabel={t('auth.hidePassword')}
          hint={passwordRule}
          {...passwordField}
          {...validation('password', passwordRule)}
          onBlur={(event) => {
            passwordField.onBlur(event);
            if (event.target.value)
              form.setValue('password', event.target.value, { dirty: false, validate: true });
          }}
        />
        <PasswordField
          label={t('auth.setupToken')}
          purpose="transient"
          showLabel={t('auth.showPassword')}
          hideLabel={t('auth.hidePassword')}
          {...registerField('setupToken')}
          {...validation('setupToken', t('auth.setupTokenRequired'))}
        />
        <Action
          type="submit"
          disabled={mustCheckStatus || operation !== null}
          loading={form.isSubmitting}
          fullWidth
        >
          {t('auth.setupSubmit')}
        </Action>
      </FoundationForm>
    </>
  );
}
