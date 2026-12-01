'use client';

import { useEffect, useRef, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { TextAreaField } from '@neocloud/ui-adapter/form-field';
import type { OfflineDownload } from '../../../src/files/downloads';
import { FilesError } from '../../../src/files/model';
import { useDownloads } from '../../../src/files/runtime';

export function DownloadSourceActions({
  task,
  disabled,
}: Readonly<{ task: OfflineDownload; disabled: boolean }>) {
  const port = useDownloads();
  const { t } = useFrontendTranslation();
  const active = useRef<AbortController>(null);
  const [pending, setPending] = useState<'copy' | 'show'>();
  const [manual, setManual] = useState(false);
  const [source, setSource] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => () => active.current?.abort(), [port]);

  async function act(action: 'copy' | 'show') {
    const controller = new AbortController();
    active.current?.abort();
    active.current = controller;
    setPending(action);
    setNotice('');
    setSource('');
    try {
      if (action === 'show') {
        const value = await port.readSource(task, controller.signal);
        if (!controller.signal.aborted) setSource(value);
      } else {
        await port.copySource(task, controller.signal);
        if (!controller.signal.aborted) {
          setManual(false);
          setNotice(t('files.downloads.copied'));
        }
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const code = error instanceof FilesError ? error.code : 'unavailable';
      if (code === 'clipboard-unavailable') {
        setManual(true);
        setNotice(t('files.downloads.sourceClipboardDenied'));
      } else {
        if (code === 'unauthenticated' || code === 'forbidden' || code === 'missing')
          setManual(false);
        setNotice(t(`files.errors.${code}`));
      }
    } finally {
      if (!controller.signal.aborted) {
        active.current = null;
        setPending(undefined);
      }
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-muted">{t('files.downloads.privateSource')}</p>
      <div className="flex flex-wrap gap-2">
        <Action
          variant="secondary"
          disabled={disabled || Boolean(pending)}
          loading={pending === 'copy'}
          onPress={() => void act('copy')}
        >
          {t('files.downloads.copySource')}
        </Action>
        {manual && !source ? (
          <Action
            variant="quiet"
            disabled={disabled || Boolean(pending)}
            loading={pending === 'show'}
            onPress={() => void act('show')}
          >
            {t('files.downloads.showSource')}
          </Action>
        ) : null}
      </div>
      {notice ? <p role="status">{notice}</p> : null}
      {source ? (
        <TextAreaField
          label={t('files.downloads.sourceAddress')}
          value={source}
          readOnly
          content="code"
          rows={3}
        />
      ) : null}
    </div>
  );
}
