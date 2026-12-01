'use client';
import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { PasswordField, TextField } from '@neocloud/ui-adapter/form-field';
import { DialogSurface } from '@neocloud/ui-adapter/overlays';
import { DisclosurePanel } from '@neocloud/ui-adapter/disclosure';
import { DescriptionList } from '@neocloud/ui-adapter/description-list';
import { Share2 } from '../../../src/files/icons';
import { shareAudienceChoice } from './share-audience-choice';
import { useFiles } from '../../../src/files/runtime';
import { FilesError, type FileEntry, type FileShare } from '../../../src/files/model';

import { SharePermissionFields, ShareExpiryFields } from './share-settings-fields';
import { initialShareExpiry, resolveShareExpiry, shareExpiryAvailable } from './share-expiry';
import { useShareExpiryPolicy } from './use-share-expiry-policy';
import { useFileTime } from './use-file-time';
import {
  readOnlySharePermissions,
  sharePermissionPreset,
  initialShareAudience,
  shareAudienceValid,
  sharePermissionsValid,
  type SharePermissions,
} from '../../../src/files/sharing';
const ShareAudienceFields = lazy(() =>
  import('./audience-fields').then((module) => ({ default: module.ShareAudienceChoiceFields })),
);
export function ShareDialog({
  entry,
  onClose,
}: Readonly<{ entry: FileEntry; onClose: () => void }>) {
  const port = useFiles();
  const time = useFileTime();
  const { t } = useFrontendTranslation();
  const [audience, setAudience] = useState(initialShareAudience);
  const [password, setPassword] = useState('');
  const [expiry, setExpiry] = useState(() => initialShareExpiry(time.region.timeZone));
  const expiryPolicy = useShareExpiryPolicy();
  const expiryAvailable = shareExpiryAvailable(expiry.mode, expiryPolicy.maxAgeSeconds);
  const [title, setTitle] = useState('');
  const [permissions, setPermissions] = useState<SharePermissions>({ ...readOnlySharePermissions });
  const [created, setCreated] = useState<FileShare>();
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [creationUncertain, setCreationUncertain] = useState(false);
  const [copied, setCopied] = useState(false);
  const formId = useId();
  const submission = useRef<'pending' | 'uncertain' | null>(null);
  const errorTarget = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (failure) errorTarget.current?.focus();
  }, [failure]);
  const errorText = (error: unknown) =>
    t(`files.errors.${error instanceof FilesError ? error.code : 'unavailable'}`);
  const failureNotice = failure ? (
    <p
      ref={errorTarget}
      tabIndex={-1}
      role="alert"
      className="text-sm text-danger outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
    >
      {failure}
    </p>
  ) : null;
  return (
    <DialogSurface
      triggerLabel={t('files.share')}
      title={t('files.share')}
      description={entry.name}
      cancelLabel={t('files.close')}
      busy={busy}
      footerAction={
        created ? (
          <Action
            onPress={() => {
              setFailure('');
              setCopied(false);
              void port
                .copyShareLink(created.token)
                .then(() => setCopied(true))
                .catch((error: unknown) => setFailure(errorText(error)));
            }}
          >
            {t(copied ? 'files.linkCopied' : 'files.copyLink')}
          </Action>
        ) : (
          <Action
            form={formId}
            type="submit"
            loading={busy}
            disabled={
              busy ||
              creationUncertain ||
              !expiryAvailable ||
              !sharePermissionsValid(permissions) ||
              !shareAudienceValid(audience)
            }
          >
            {t('files.createShare')}
          </Action>
        )
      }
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {created ? (
        <div className="space-y-5">
          <div className="flex items-center gap-3" role="status">
            <span
              className="grid size-10 shrink-0 place-items-center rounded-action bg-brand-soft text-brand"
              aria-hidden="true"
            >
              <Share2 className="size-5" />
            </span>
            <h3 className="text-base font-semibold">{t('files.collaboration.linkReady')}</h3>
          </div>
          <a
            href={port.shareLink(created.token)}
            target="_blank"
            rel="noopener noreferrer"
            className="block break-all rounded-control bg-surface-muted p-3 text-sm leading-6 text-brand underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {port.shareLink(created.token)}
          </a>
          <DescriptionList
            label={t('files.collaboration.details')}
            items={[
              {
                id: 'audience',
                term: t('files.collaboration.audienceChoice'),
                description: t(
                  `files.collaboration.audiences.${shareAudienceChoice(created.audience)}`,
                ),
              },
              {
                id: 'permissions',
                term: t('files.collaboration.permissions'),
                description: t(
                  `files.collaboration.presets.${sharePermissionPreset(created.permissions)}`,
                ),
              },
              {
                id: 'expires',
                term: t('files.shareExpires'),
                description: time.full(created.expiresAt),
              },
              {
                id: 'password',
                term: t('files.collaboration.passwordStatus'),
                description: t(
                  created.hasPassword ? 'files.shareProtected' : 'files.collaboration.noPassword',
                ),
              },
            ]}
            columns={2}
          />
          <p className="text-sm leading-6 text-ink-muted">
            {t(created.hasPassword ? 'files.collaboration.passwordReminder' : 'files.shareCreated')}
          </p>
          {failureNotice}
        </div>
      ) : (
        <form
          id={formId}
          className="space-y-5"
          aria-busy={busy || undefined}
          onSubmit={(event) => {
            event.preventDefault();
            if (submission.current || !expiryAvailable) return;
            setFailure('');
            const resolved = resolveShareExpiry(expiry);
            if (!resolved.ok) {
              setFailure(t('files.time.' + resolved.code));
              return;
            }
            submission.current = 'pending';
            setBusy(true);
            void port
              .createShare({
                rootId: entry.id,
                audience,
                password,
                title,
                permissions,
                ...resolved.value,
              })
              .then((value) => {
                setCreated(value);
                setPassword('');
              })
              .catch((error: unknown) => {
                if (
                  !(error instanceof FilesError) ||
                  error.code === 'unavailable' ||
                  error.code === 'timeout' ||
                  error.code === 'canceled'
                ) {
                  submission.current = 'uncertain';
                  setCreationUncertain(true);
                  setFailure(t('files.collaboration.creationUncertain'));
                } else {
                  setFailure(errorText(error));
                }
              })
              .finally(() => {
                if (submission.current === 'pending') submission.current = null;
                setBusy(false);
              });
          }}
        >
          <fieldset disabled={busy || creationUncertain} className="min-w-0 space-y-5">
            <Suspense fallback={<p role="status">{t('files.access.loading')}</p>}>
              <ShareAudienceFields
                value={audience}
                onChange={setAudience}
                rootKind={entry.kind === 'file' ? 'file' : 'folder'}
              />
            </Suspense>
            <SharePermissionFields
              value={permissions}
              onChange={setPermissions}
              rootKind={entry.kind}
            />
            <ShareExpiryFields
              value={expiry}
              policy={expiryPolicy}
              onChange={(value) => {
                setExpiry(value);
                setFailure('');
              }}
            />
            <PasswordField
              label={t('files.sharePassword')}
              hint={t('files.sharePasswordHint')}
              purpose="new"
              showLabel={t('files.showPassword')}
              hideLabel={t('files.hidePassword')}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <DisclosurePanel title={t('files.collaboration.optionalTitle')}>
              <TextField
                label={t('files.collaboration.title')}
                hint={t('files.collaboration.titleHint')}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </DisclosurePanel>
          </fieldset>
          {failureNotice}
          {creationUncertain ? (
            <div className="flex flex-wrap items-center gap-3">
              <a
                href={port.destinationHref('shares')}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-control text-sm font-medium text-brand underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                {t('files.collaboration.checkCreatedShare')}
              </a>
              <Action
                variant="quiet"
                onPress={() => {
                  if (submission.current !== 'uncertain') return;
                  submission.current = null;
                  setCreationUncertain(false);
                  setFailure('');
                }}
              >
                {t('files.collaboration.createAfterChecking')}
              </Action>
            </div>
          ) : null}
        </form>
      )}
    </DialogSurface>
  );
}
