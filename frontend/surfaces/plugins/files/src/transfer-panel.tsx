'use client';
import { useEffect, useRef, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { TextField, SelectField } from '@neocloud/ui-adapter/form-field';
import { ProgressMeter } from '@neocloud/ui-adapter/progress-meter';
import { DialogSurface } from '@neocloud/ui-adapter/overlays';
import { StateSurface } from '@neocloud/ui-adapter/state-surface';
import { StatusPill } from '@neocloud/ui-adapter/status-pill';
import { FilesError, type FileListing } from '../../../src/files/model';
import { formatFileBytes } from '../../../src/files/format';
import {
  transferMatches,
  transferNeedsAttention,
  transferReplacementVersionChanged,
  type TransferFilter,
  type TransferItem,
} from '../../../src/files/transfers';
import { useFiles, useTransfers, useTransferSnapshot } from '../../../src/files/runtime';
import { Cloud } from '../../../src/files/icons';
import { FileLink } from './file-link';
import { OwnFolderPicker } from './own-folder-picker';
import { useFileTime } from './use-file-time';

function bytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KiB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MiB`;
  return `${(value / 1024 ** 3).toFixed(1)} GiB`;
}
const compactItemCount = 8;

export function TransferPanel({ compact = false }: Readonly<{ compact?: boolean }>) {
  const time = useFileTime();
  const port = useTransfers(),
    files = useFiles(),
    snapshot = useTransferSnapshot();
  const { t } = useFrontendTranslation();
  const [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<TransferItem>(),
    [parent, setParent] = useState(''),
    [name, setName] = useState('');
  const [directory, setDirectory] = useState<FileListing>(),
    [targetFailure, setTargetFailure] = useState('');
  const targetReady =
    directory !== undefined && (directory.breadcrumbs.at(-1)?.id ?? '') === parent;
  const targetRequest = useRef<symbol>(undefined);
  const [limits, setLimits] = useState<Pick<FileListing, 'maxFileBytes' | 'concurrentUploads'>>();
  const errorText = (error: unknown) =>
    t(`files.errors.${error instanceof FilesError ? error.code : 'unavailable'}`);
  useEffect(() => {
    const controller = new AbortController();
    void files
      .list(
        {
          parent: '',
          category: '',
          search: '',
          trash: false,
          sort: 'name',
          desc: false,
          page: 1,
          pageSize: 1,
        },
        controller.signal,
      )
      .then(({ maxFileBytes, concurrentUploads }) => {
        if (!controller.signal.aborted) setLimits({ maxFileBytes, concurrentUploads });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLimits(undefined);
      });
    return () => controller.abort();
  }, [files]);
  useEffect(() => {
    // 紧凑面板展示本标签已载入的队列，保留刚完成的回执；完整历史由传输中心读取。
    if (compact && port.getSnapshot().items.length) return;
    let current = true;
    void port.refresh(compact ? 'active' : '').catch((error) => {
      if (current)
        setNotice(t(`files.errors.${error instanceof FilesError ? error.code : 'unavailable'}`));
    });
    return () => {
      current = false;
    };
  }, [port, compact, t]);
  useEffect(
    () => () => {
      targetRequest.current = undefined;
    },
    [],
  );
  async function act(action: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    try {
      await action();
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  async function confirmTarget() {
    if (!target || !targetReady || !name.trim()) throw new FilesError('invalid');
    if (targetRequest.current) throw new FilesError('busy');
    const request = Symbol();
    targetRequest.current = request;
    setBusy(true);
    setTargetFailure('');
    try {
      await port.retarget(target.id, parent, name);
      if (targetRequest.current !== request) throw new FilesError('canceled');
    } catch (error) {
      if (targetRequest.current === request) setTargetFailure(errorText(error));
      throw error;
    } finally {
      if (targetRequest.current === request) {
        targetRequest.current = undefined;
        setBusy(false);
      }
    }
  }
  function failureText(code: string) {
    if (code === 'filename-restricted' || code === transferReplacementVersionChanged)
      return t(`files.errors.${code}`);
    if (['staging', 'checksum', 'destination', 'storage'].includes(code))
      return t(`files.transferFailure.${code}`);
    return t(
      `files.errors.${['unavailable', 'unauthenticated', 'forbidden', 'missing', 'conflict', 'quota', 'large', 'busy', 'unsupported', 'invalid', 'locked', 'canceled', 'expired'].includes(code) ? code : 'unavailable'}`,
    );
  }
  let visible: readonly TransferItem[];
  if (compact) {
    const attention = snapshot.items.filter(transferNeedsAttention).slice(-compactItemCount);
    const remaining = compactItemCount - attention.length;
    const recent = remaining
      ? snapshot.items.filter((item) => !transferNeedsAttention(item)).slice(-remaining)
      : [];
    visible = [...attention, ...recent];
  } else {
    visible = snapshot.items.filter((item) => transferMatches(item, snapshot.filter));
  }
  return (
    <section
      aria-label={t('files.uploads')}
      className="min-w-0 rounded-panel border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">{t('files.uploads')}</h2>
        <div className="flex flex-wrap gap-2">
          {compact ? (
            <FileLink target="transfers" className="text-sm font-semibold text-brand">
              {t('files.transferCenter')}
            </FileLink>
          ) : null}
          <Action
            size="sm"
            variant="quiet"
            disabled={busy || snapshot.loading}
            onPress={() => {
              void act(() => port.refresh(snapshot.filter));
            }}
          >
            {t('files.refresh')}
          </Action>
          <Action
            size="sm"
            variant="secondary"
            disabled={busy}
            onPress={() => {
              void act(port.pauseAll);
            }}
          >
            {t('files.pauseAll')}
          </Action>
          <Action
            size="sm"
            variant="secondary"
            disabled={busy}
            onPress={() => {
              void act(port.resumeAll);
            }}
          >
            {t('files.resumeAll')}
          </Action>
        </div>
      </div>
      {limits ? (
        <p className="mt-2 text-xs text-ink-muted">
          {t('files.uploadLimit', {
            size: formatFileBytes(limits.maxFileBytes),
            count: limits.concurrentUploads,
          })}
        </p>
      ) : null}
      {!compact ? (
        <div className="mt-4 max-w-xs">
          <SelectField
            label={t('files.transferFilter')}
            value={snapshot.filter}
            onValueChange={(value) => {
              void act(() => port.refresh(value as TransferFilter));
            }}
            options={[
              { value: '', label: t('files.transferAll') },
              { value: 'active', label: t('files.transferActive') },
              { value: 'attention', label: t('files.transferAttention') },
              { value: 'completed', label: t('files.transferCompleted') },
            ]}
          />
        </div>
      ) : null}
      {snapshot.loading ? (
        <p role="status" className="mt-3 text-sm text-ink-muted">
          {t('files.loading')}
        </p>
      ) : null}
      {notice || snapshot.failure ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {notice || failureText(snapshot.failure)}
        </p>
      ) : null}
      {snapshot.persistenceFailure ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {t('files.pendingPersistenceFailure')}
        </p>
      ) : null}
      {!visible.length && !snapshot.loading && !snapshot.failure ? (
        <StateSurface
          state="empty"
          icon={<Cloud />}
          title={t('files.noTransfers')}
          description={t('files.transferResumeHint')}
        />
      ) : null}
      <ul className="mt-3 divide-y divide-border">
        {visible.map((item) => {
          const hashing = item.phase === 'hashing';
          const amount = hashing ? item.hashBytes : item.confirmedBytes;
          const percent =
            item.phase === 'completed'
              ? 100
              : item.sizeBytes
                ? Math.round((amount / item.sizeBytes) * 1000) / 10
                : 0;
          const active = ['waiting', 'hashing', 'uploading', 'publishing'].includes(item.phase);
          const finished = ['completed', 'canceled', 'expired'].includes(item.phase);
          const replacementChanged =
            item.replacementId && item.failure === transferReplacementVersionChanged;
          return (
            <li key={item.id} className="min-w-0 space-y-3 py-4" data-transfer-id={item.id}>
              <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-3">
                <span className="min-w-0 flex-1 break-words font-medium">{item.name}</span>
                {item.replacementId ? (
                  <span className="text-xs text-warning">{t('files.versions.upload')}</span>
                ) : null}
                <StatusPill
                  tone={
                    item.phase === 'completed'
                      ? 'success'
                      : item.phase === 'failed'
                        ? 'danger'
                        : item.phase === 'paused' || item.phase === 'canceled'
                          ? 'warning'
                          : 'neutral'
                  }
                >
                  {t(`files.transferPhase.${item.phase}`)}
                </StatusPill>
              </div>
              {item.expiresAt && !finished ? (
                <p className="break-words text-xs text-ink-muted">
                  {t('files.time.transferExpires', { value: time.full(item.expiresAt) })}
                </p>
              ) : null}
              {finished ? null : item.sizeKnown ? (
                <ProgressMeter value={percent} label={t(`files.transferPhase.${item.phase}`)} />
              ) : (
                <p role="status" className="text-sm text-ink-muted">
                  {t('files.unknownTransferSize')}
                </p>
              )}
              <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-ink-muted">
                <span>
                  {bytes(item.confirmedBytes)} /{' '}
                  {item.sizeKnown ? bytes(item.sizeBytes) : t('files.unknownTransferSize')}
                </span>
                {item.phase === 'uploading' && item.bytesPerSecond > 0 ? (
                  <span>
                    {t('files.transferSpeed', { speed: bytes(item.bytesPerSecond) })}
                    {item.remainingSeconds === null
                      ? ''
                      : ` · ${t('files.transferETA', { seconds: item.remainingSeconds })}`}
                  </span>
                ) : null}
                <span className="min-w-0 break-words">
                  {t('files.transferDestination')}{' '}
                  {item.destinationAvailable ||
                  (replacementChanged && !finished && !item.serverId) ? (
                    <button
                      type="button"
                      className="text-brand underline"
                      onClick={() => {
                        files.openFolder(item.parentId);
                      }}
                    >
                      {!item.serverId
                        ? t('files.transferOpenOriginalFolder')
                        : item.destinationPath === '/'
                          ? t('files.nav')
                          : item.destinationPath}
                    </button>
                  ) : (
                    t(
                      item.serverId
                        ? 'files.transferUnavailableDestination'
                        : 'files.transferPreparingDestination',
                    )
                  )}
                </span>
              </div>
              {item.failure && !(replacementChanged && finished) ? (
                <p role="alert" className="text-sm text-danger">
                  {failureText(item.failure)}
                </p>
              ) : null}
              {item.failure === 'filename-restricted' &&
              item.source === 'tus' &&
              !item.replacementId ? (
                <p className="text-xs text-ink-muted">{t('files.transferRenameSourceHint')}</p>
              ) : null}
              {item.phase === 'needs-source' && !replacementChanged ? (
                <p className="text-xs text-ink-muted">{t('files.transferResumeHint')}</p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {active ? (
                  <Action
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onPress={() => {
                      void act(() => port.pause(item.id));
                    }}
                  >
                    {t('files.pause')}
                  </Action>
                ) : null}
                {item.source === 'tus' &&
                !replacementChanged &&
                ['paused', 'failed', 'attention'].includes(item.phase) &&
                (item.hasSource || item.confirmedBytes === item.sizeBytes) ? (
                  <Action
                    size="sm"
                    disabled={busy}
                    onPress={() => {
                      void act(() => port.resume(item.id));
                    }}
                  >
                    {t(
                      item.confirmedBytes === item.sizeBytes
                        ? 'files.finishTransfer'
                        : 'files.resume',
                    )}
                  </Action>
                ) : null}
                {item.source === 'tus' && !replacementChanged && !finished && !active ? (
                  <Action
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onPress={() => {
                      void act(() => port.reselect(item.id));
                    }}
                  >
                    {t('files.reselectSource')}
                  </Action>
                ) : null}
                {item.source === 'tus' &&
                !item.replacementId &&
                item.phase === 'attention' &&
                item.confirmedBytes === item.sizeBytes ? (
                  <Action
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onPress={() => {
                      setTarget(item);
                      setParent(item.parentId);
                      setDirectory(undefined);
                      setName(item.name);
                      setTargetFailure('');
                    }}
                  >
                    {t('files.retargetTransfer')}
                  </Action>
                ) : null}
                {!finished ? (
                  <Action
                    size="sm"
                    variant="quiet"
                    disabled={busy}
                    onPress={() => {
                      void act(() => port.cancel(item.id));
                    }}
                  >
                    {t('files.cancel')}
                  </Action>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {!compact && snapshot.nextCursor ? (
        <Action
          variant="secondary"
          disabled={busy || snapshot.loading}
          onPress={() => {
            void act(() => port.refresh(snapshot.filter, snapshot.nextCursor));
          }}
        >
          {t('files.nextTransferPage')}
        </Action>
      ) : null}
      {target ? (
        <DialogSurface
          key={target.id}
          triggerLabel={t('files.retargetTransfer')}
          title={t('files.retargetTransfer')}
          description={t('files.retargetHint')}
          cancelLabel={t('files.cancel')}
          confirmLabel={t('files.finishTransfer')}
          isOpen
          onOpenChange={(open) => {
            if (open) return;
            if (targetRequest.current) {
              targetRequest.current = undefined;
              setBusy(false);
            }
            setTarget(undefined);
          }}
          confirmDisabled={!targetReady || !name.trim() || busy}
          {...(targetFailure ? { failureMessage: targetFailure } : {})}
          onConfirm={confirmTarget}
        >
          <fieldset disabled={busy} className="min-w-0 space-y-4">
            <TextField
              label={t('files.name')}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setTargetFailure('');
              }}
            />
            <OwnFolderPicker
              value={parent}
              onChange={(next) => {
                setParent(next);
                setTargetFailure('');
              }}
              onListing={setDirectory}
            />
          </fieldset>
        </DialogSurface>
      ) : null}
    </section>
  );
}
