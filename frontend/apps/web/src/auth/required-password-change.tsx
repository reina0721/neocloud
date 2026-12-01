'use client';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { FoundationForm, useFoundationForm } from '@neocloud/form-foundation';
import { Page, PageHeader } from '@neocloud/surface-foundation/layout';
import { PasswordField } from '@neocloud/ui-adapter/form-field';
import { Action } from '@neocloud/ui-adapter/action';
import { AlertBanner } from '@neocloud/ui-adapter/feedback';
import { useFrontendTranslation } from '@neocloud/i18n';
import { AuthFrame } from './frame';
import { readAuthConfig } from './config';
import { AuthError, authPageHref } from './contract';
import { ApiError, createJsonClient } from '../api/json-client';
import { useAuth } from './context';
import { passwordRuleMessage, usePasswordPolicy } from './password-policy';
import { isCurrentPasswordMismatch } from './password-change-problem';

function passwordChangeError(error: unknown): string {
  if (error instanceof AuthError && error.code === 'configuration')
    return 'auth.errors.configuration';
  if (!(error instanceof ApiError)) return 'auth.changePasswordUnavailable';
  if (error.code === 'network' || error.code === 'timeout' || error.code === 'protocol')
    return `auth.errors.${error.code}`;
  if (isCurrentPasswordMismatch(error)) return 'auth.changePasswordCurrentMismatch';
  if (error.status === 401) return 'auth.changePasswordAuthentication';
  if (error.status === 403) return 'auth.changePasswordForbidden';
  if (error.status === 422) return 'auth.changePasswordPolicy';
  if (error.status === 409) {
    const payload = error.payload;
    const problem =
      payload && typeof payload === 'object' && 'error' in payload ? payload.error : null;
    if (
      problem &&
      typeof problem === 'object' &&
      'reason' in problem &&
      problem.reason === 'stale-version'
    )
      return 'auth.changePasswordStale';
    return 'auth.changePasswordReused';
  }
  return 'auth.changePasswordUnavailable';
}

export function RequiredPasswordChange({ returnTo }: Readonly<{ returnTo?: string }>) {
  const { t } = useFrontendTranslation();
  const auth = useAuth();
  const policy = usePasswordPolicy(true);
  const [failure, setFailure] = useState<string>();
  const currentPasswordRef = useRef<HTMLInputElement | null>(null);
  const passwordChange = useRef<AbortController>(null);
  const accountId = auth.session?.user.id;
  const sessionId = auth.session?.sessionId;
  const scope = useMemo(
    () => ({ accountId, sessionId, returnTo }),
    [accountId, sessionId, returnTo],
  );
  const committedScope = useRef<typeof scope>(null);
  const form = useFoundationForm<{ currentPassword: string; newPassword: string }>({
    schema: () =>
      import('@neocloud/surface/identity').then((module) => module.changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });
  const currentPassword = form.registerField('currentPassword');
  const currentPasswordMismatch = failure === 'auth.changePasswordCurrentMismatch';
  useLayoutEffect(() => {
    committedScope.current = scope;
    return () => {
      committedScope.current = null;
      const request = passwordChange.current;
      passwordChange.current = null;
      request?.abort();
    };
  }, [scope]);
  useEffect(() => {
    if (!form.isSubmitting && currentPasswordMismatch) currentPasswordRef.current?.focus();
  }, [currentPasswordMismatch, form.isSubmitting]);
  return (
    <AuthFrame>
      <Page>
        <PageHeader
          title={t('auth.requiredPasswordTitle')}
          description={t('auth.requiredPasswordDescription')}
        />
        {failure && !currentPasswordMismatch ? (
          <AlertBanner
            tone="danger"
            announcement="urgent"
            title={t('auth.changePasswordFailure')}
            description={t(failure)}
            icon={<AlertTriangle aria-hidden="true" />}
          />
        ) : null}
        <FoundationForm
          form={form}
          className="grid gap-5"
          onSubmit={async (values) => {
            if (committedScope.current !== scope || passwordChange.current) return;
            const request = new AbortController();
            passwordChange.current = request;
            setFailure(undefined);
            try {
              const config = readAuthConfig();
              if (config.mode !== 'backend') throw new AuthError('configuration');
              await createJsonClient(config.apiBaseUrl)('/auth/password', {
                method: 'POST',
                body: values,
                signal: request.signal,
              });
              if (request.signal.aborted) return;
              const login = returnTo ? authPageHref('/login', returnTo) : '/login';
              auth.expire();
              window.location.replace(login);
            } catch (error) {
              if (!request.signal.aborted) setFailure(passwordChangeError(error));
            } finally {
              if (passwordChange.current === request) passwordChange.current = null;
            }
          }}
        >
          <PasswordField
            label={t('auth.currentPassword')}
            purpose="current"
            showLabel={t('auth.showPassword')}
            hideLabel={t('auth.hidePassword')}
            {...currentPassword}
            ref={(instance) => {
              currentPasswordRef.current = instance;
              currentPassword.ref(instance);
            }}
            onChange={(event) => {
              if (currentPasswordMismatch) setFailure(undefined);
              currentPassword.onChange(event);
            }}
            {...(currentPasswordMismatch || form.hasError('currentPassword')
              ? {
                  error: t(
                    currentPasswordMismatch
                      ? 'auth.changePasswordCurrentMismatch'
                      : 'auth.changePasswordCurrentInput',
                  ),
                }
              : {})}
          />
          <PasswordField
            label={t('auth.newPassword')}
            {...(policy
              ? {
                  hint: t(passwordRuleMessage(policy), {
                    minLength: policy.minLength,
                    maxLength: policy.maxLength,
                  }),
                }
              : {})}
            purpose="new"
            showLabel={t('auth.showPassword')}
            hideLabel={t('auth.hidePassword')}
            {...form.registerField('newPassword')}
            {...(form.hasError('newPassword') ? { error: t('auth.changePasswordNewInput') } : {})}
          />
          <Action type="submit" loading={form.isSubmitting}>
            {t('auth.changePasswordSubmit')}
          </Action>
        </FoundationForm>
      </Page>
    </AuthFrame>
  );
}
