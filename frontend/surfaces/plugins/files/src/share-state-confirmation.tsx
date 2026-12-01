'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { useFeedback } from '@neocloud/ui-adapter/feedback-context';
import { ConfirmDialog } from '@neocloud/ui-adapter/overlays';
import { FilesError, type FileShare } from '../../../src/files/model';
import { useFiles } from '../../../src/files/runtime';
import { useFileTime } from './use-file-time';

export type ShareStateCommand = Readonly<
  { share: FileShare } & ({ kind: 'revoke' } | { kind: 'state'; enabled: boolean })
>;

export function ShareStateConfirmation({
  command,
  onClose,
  onSettled,
}: Readonly<{
  command: ShareStateCommand;
  onClose: (refreshNeeded: boolean) => void;
  onSettled: () => void;
}>) {
  const files = useFiles();
  const { t } = useFrontendTranslation();
  const { notify } = useFeedback();
  const time = useFileTime();
  const [share, setShare] = useState(command.share);
  const [failure, setFailure] = useState('');
  const [requiresRead, setRequiresRead] = useState<'uncertain' | 'conflict' | 'missing'>();
  const [readFailure, setReadFailure] = useState('');
  const [reading, setReading] = useState(false);
  const [review, setReview] = useState(0);
  const lifetime = useRef<{ read: AbortController | null } | null>(null);
  useLayoutEffect(() => {
    const scope: { read: AbortController | null } = { read: null };
    lifetime.current = scope;
    return () => {
      lifetime.current = null;
      scope.read?.abort();
    };
  }, [files]);
  const label =
    command.kind === 'revoke'
      ? t('files.revokeShare')
      : t(command.enabled ? 'files.collaboration.resume' : 'files.collaboration.pause');

  async function confirm() {
    const scope = lifetime.current;
    if (!scope || scope.read || requiresRead) throw new FilesError('canceled');
    setFailure('');
    try {
      if (command.kind === 'revoke') await files.revokeShare(share.id);
      else await files.setShareEnabled(share, command.enabled);
    } catch (error) {
      if (lifetime.current === scope) {
        const code = error instanceof FilesError ? error.code : 'unavailable';
        if (code === 'unavailable' || code === 'timeout' || code === 'canceled') {
          setRequiresRead('uncertain');
          setFailure(t('files.collaboration.changeUncertain'));
        } else {
          if (code === 'conflict' || code === 'missing') setRequiresRead(code);
          setFailure(
            code === 'conflict'
              ? t('files.collaboration.changeConflict')
              : t(`files.errors.${code}`),
          );
        }
      }
      throw error;
    }
    if (lifetime.current === scope) onSettled();
  }

  async function readCurrent() {
    const scope = lifetime.current;
    if (!scope || scope.read || !requiresRead) return;
    const request = new AbortController();
    scope.read = request;
    setReading(true);
    setReadFailure('');
    try {
      const latest = await files.readShare(share.id, request.signal);
      if (request.signal.aborted || lifetime.current !== scope) return;
      if (latest.id !== share.id || latest.revision < share.revision) {
        setReadFailure(t('files.collaboration.currentStateUnavailable'));
        return;
      }
      if (
        latest.status === 'revoked' ||
        (command.kind === 'state' &&
          (latest.status === 'expired' || latest.enabled === command.enabled))
      ) {
        notify({
          title: t('files.collaboration.currentShareStatus', {
            status: t(`files.shareStatuses.${latest.status}`),
          }),
          tone: 'info',
        });
        onSettled();
        return;
      }
      if (requiresRead === 'conflict' && latest.revision === share.revision) {
        setReadFailure(t('files.collaboration.currentStateUnavailable'));
        return;
      }
      setShare(latest);
      setRequiresRead(undefined);
      setFailure('');
      setReview((previous) => previous + 1);
    } catch (error) {
      if (request.signal.aborted || lifetime.current !== scope) return;
      if (error instanceof FilesError && error.code === 'missing') {
        notify({ title: t('files.collaboration.currentShareMissing'), tone: 'info' });
        onSettled();
      } else if (
        error instanceof FilesError &&
        (error.code === 'unauthenticated' || error.code === 'forbidden')
      ) {
        setReadFailure(t(`files.errors.${error.code}`));
      } else {
        setReadFailure(t('files.collaboration.readCurrentFailed'));
      }
    } finally {
      if (lifetime.current === scope) {
        scope.read = null;
        setReading(false);
      }
    }
  }

  return (
    <ConfirmDialog
      key={review}
      triggerLabel={label}
      title={label}
      description={t(
        command.kind === 'revoke'
          ? 'files.collaboration.revokeHint'
          : command.enabled
            ? 'files.collaboration.resumeHint'
            : 'files.collaboration.pauseHint',
      )}
      impact={
        <div className="space-y-2">
          <p>{share.title || share.name || t('files.collaboration.unavailableName')}</p>
          {review > 0 && !requiresRead ? (
            <div role="status" className="text-sm text-ink-muted">
              <p>
                {t('files.collaboration.currentShareStatus', {
                  status: t(`files.shareStatuses.${share.status}`),
                })}
              </p>
              <p>
                {t('files.shareExpires')}{' '}
                <time dateTime={share.expiresAt}>{time.full(share.expiresAt)}</time>
              </p>
              <p>{t('files.collaboration.reviewCurrentState')}</p>
            </div>
          ) : null}
          {requiresRead ? (
            <Action
              variant="secondary"
              size="sm"
              loading={reading}
              onPress={() => void readCurrent()}
            >
              {t('files.collaboration.readCurrentState')}
            </Action>
          ) : null}
          {readFailure ? (
            <p role="alert" className="text-danger">
              {readFailure}
            </p>
          ) : null}
        </div>
      }
      tone={command.kind === 'revoke' ? 'danger' : 'primary'}
      cancelLabel={t('files.cancel')}
      confirmLabel={command.kind === 'revoke' ? label : t('files.collaboration.confirm')}
      confirmDisabled={reading || Boolean(requiresRead)}
      failureMessage={failure}
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose(Boolean(requiresRead));
      }}
      onConfirm={confirm}
    />
  );
}
