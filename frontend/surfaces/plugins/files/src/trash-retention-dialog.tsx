'use client';
import { useEffect, useRef, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { TextField } from '@neocloud/ui-adapter/form-field';
import { DialogSurface } from '@neocloud/ui-adapter/overlays';
import { FilesError, type FilesErrorCode } from '../../../src/files/model';
import { useFiles } from '../../../src/files/runtime';
import {
  maxTrashRetentionDays,
  trashRetentionSchema,
  type TrashRetention,
} from '../../../src/files/trash-retention';

export default function TrashRetentionDialog({ onClose }: { onClose: () => void }) {
  const { loadTrashRetention, saveTrashRetention } = useFiles();
  const { t } = useFrontendTranslation();
  const request = useRef<AbortController>(null);
  const [policy, setPolicy] = useState<TrashRetention>();
  const [days, setDays] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [failure, setFailure] = useState('');
  const [readFailure, setReadFailure] = useState<FilesErrorCode>();
  const [conflict, setConflict] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    void loadTrashRetention(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setPolicy(result);
        setDays(String(result.days));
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
    return () => controller.abort();
  }, [loadTrashRetention, refresh]);
  const waitingForPolicy = loading || conflict || Boolean(readFailure);

  return (
    <DialogSurface
      isOpen
      triggerLabel={t('files.trashRetention.title')}
      title={t('files.trashRetention.title')}
      description={t('files.trashRetention.description')}
      cancelLabel={t('files.close')}
      confirmLabel={t('files.save')}
      confirmDisabled={!policy || waitingForPolicy}
      failureMessage={failure}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onConfirm={async () => {
        const signal = request.current?.signal;
        if (!policy || waitingForPolicy || !signal || signal.aborted)
          throw new FilesError('canceled');
        const parsed = trashRetentionSchema.safeParse({
          days: /^\d+$/.test(days) ? Number(days) : Number.NaN,
          revision: policy.revision,
        });
        if (!parsed.success) {
          setFailure(t('files.trashRetention.invalid'));
          throw new FilesError('invalid');
        }
        setFailure('');
        try {
          await saveTrashRetention(parsed.data, signal);
        } catch (error) {
          if (!signal.aborted) {
            const conflict = error instanceof FilesError && error.code === 'conflict';
            if (conflict) setConflict(true);
            setFailure(
              t(
                conflict
                  ? 'files.retention.conflict'
                  : 'files.errors.' + (error instanceof FilesError ? error.code : 'unavailable'),
              ),
            );
          }
          throw error;
        }
      }}
    >
      <div className="min-w-0 space-y-4">
        {loading ? <p role="status">{t('files.trashRetention.loading')}</p> : null}
        {policy ? (
          <TextField
            label={t('files.trashRetention.days')}
            hint={t('files.trashRetention.hint', { max: maxTrashRetentionDays })}
            inputMode="numeric"
            value={days}
            disabled={waitingForPolicy}
            onChange={(event) => setDays(event.target.value)}
          />
        ) : null}
        {readFailure ? (
          <p role="alert" className="text-sm text-danger">
            {t('files.errors.' + readFailure)}
          </p>
        ) : null}
        {!loading && (conflict || readFailure) ? (
          <Action
            variant="secondary"
            onPress={() => {
              setReadFailure(undefined);
              setLoading(true);
              setRefresh((value) => value + 1);
            }}
          >
            {t(conflict ? 'files.retention.latest' : 'files.retention.retry')}
          </Action>
        ) : null}
      </div>
    </DialogSurface>
  );
}
