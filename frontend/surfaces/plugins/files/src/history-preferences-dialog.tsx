'use client';
import { useEffect, useRef, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { SwitchField, TextField } from '@neocloud/ui-adapter/form-field';
import { DialogSurface } from '@neocloud/ui-adapter/overlays';
import { FilesError, type FilesErrorCode } from '../../../src/files/model';
import { parseHistoryDraft, type HistoryPreferences } from '../../../src/files/history-preferences';
import { useFiles } from '../../../src/files/runtime';

export function HistoryPreferencesDialog({ onClose }: { onClose: () => void }) {
  const { loadHistoryPreferences, saveHistoryPreferences } = useFiles();
  const { t } = useFrontendTranslation();
  const [draft, setDraft] = useState<HistoryPreferences>();
  const [extensions, setExtensions] = useState(''),
    [maximum, setMaximum] = useState('0');
  const [failure, setFailure] = useState(''),
    [readFailure, setReadFailure] = useState<FilesErrorCode>(),
    [conflict, setConflict] = useState(false),
    [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void loadHistoryPreferences(controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setDraft(value);
        setExtensions(value.extensions.join(', '));
        setMaximum(String(value.maxVersions));
        setFailure('');
        setReadFailure(undefined);
        setConflict(false);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setReadFailure(error instanceof FilesError ? error.code : 'unavailable');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [loadHistoryPreferences, reload]);
  const waitingForPreferences = loading || conflict || Boolean(readFailure);
  function readLatest() {
    setReadFailure(undefined);
    setLoading(true);
    setReload((value) => value + 1);
  }
  return (
    <DialogSurface
      isOpen
      triggerLabel={t('files.retention.title')}
      title={t('files.retention.title')}
      description={t('files.retention.description')}
      cancelLabel={t('files.close')}
      confirmLabel={t('files.retention.save')}
      confirmDisabled={!draft || waitingForPreferences}
      failureMessage={failure}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onConfirm={async () => {
        const signal = lifetime.current?.signal;
        if (!draft || waitingForPreferences || !signal || signal.aborted)
          throw new FilesError('canceled');
        const parsed = parseHistoryDraft(draft, extensions, maximum);
        if (!parsed.success) {
          setFailure(t('files.retention.invalid'));
          throw new FilesError('invalid');
        }
        setFailure('');
        try {
          await saveHistoryPreferences(parsed.data, signal);
        } catch (error) {
          if (signal.aborted) throw error;
          const changed = error instanceof FilesError && error.code === 'conflict';
          setConflict(changed);
          setFailure(
            t(
              changed
                ? 'files.retention.conflict'
                : 'files.errors.' + (error instanceof FilesError ? error.code : 'unavailable'),
            ),
          );
          throw error;
        }
      }}
    >
      <div className="min-w-0 space-y-4">
        {loading ? <p role="status">{t('files.retention.loading')}</p> : null}
        {draft ? (
          <>
            <SwitchField
              label={t('files.retention.enabled')}
              description={t('files.retention.enabledHint')}
              checked={draft.enabled}
              disabled={waitingForPreferences}
              onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
            />
            <TextField
              label={t('files.retention.extensions')}
              hint={t('files.retention.extensionsHint')}
              value={extensions}
              disabled={waitingForPreferences}
              onChange={(event) => setExtensions(event.target.value)}
            />
            <TextField
              label={t('files.retention.max')}
              hint={t('files.retention.maxHint')}
              value={maximum}
              disabled={waitingForPreferences}
              onChange={(event) => setMaximum(event.target.value)}
            />
            <p className="text-sm text-ink-muted">{t('files.retention.warning')}</p>
          </>
        ) : null}
        {readFailure ? (
          <p role="alert" className="text-sm text-danger">
            {t('files.errors.' + readFailure)}
          </p>
        ) : null}
        {!loading && (conflict || !draft || !!readFailure) ? (
          <Action variant="secondary" onPress={readLatest}>
            {t(conflict ? 'files.retention.latest' : 'files.retention.retry')}
          </Action>
        ) : null}
      </div>
    </DialogSurface>
  );
}
