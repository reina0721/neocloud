'use client';
import { useEffect, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { DialogSurface, PopoverCard } from '@neocloud/ui-adapter/overlays';
import { useFileNavigation, useFiles } from '../../../src/files/runtime';
import { Pin as PinIcon } from '../../../src/files/icons';
import { FilesError } from '../../../src/files/model';
import type { Pin, PinListing, PinTarget } from '../../../src/files/navigation';

export function PinnedLinks({
  refreshKey = 0,
  compact = false,
  onNavigate,
  currentParent,
}: {
  refreshKey?: number;
  compact?: boolean;
  onNavigate?: () => void;
  currentParent?: string | undefined;
}) {
  const nav = useFileNavigation(),
    files = useFiles(),
    { t } = useFrontendTranslation();
  const [snapshot, setSnapshot] = useState<PinListing>(),
    [failure, setFailure] = useState(''),
    [revision, setRevision] = useState(0),
    [compactOpen, setCompactOpen] = useState(false),
    [managing, setManaging] = useState(false),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void nav
      .pins(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setSnapshot(value);
          setFailure('');
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setFailure(t(`files.errors.${error instanceof FilesError ? error.code : 'unavailable'}`));
      });
    return () => controller.abort();
  }, [nav, revision, refreshKey, t]);
  const label = (pin: Pin) =>
    pin.name ||
    (pin.targetKind === 'shared'
      ? t('files.navigation.title')
      : pin.targetKind === 'folder' && !pin.targetId
        ? t('files.nav')
        : t('files.navigation.unavailablePin'));
  async function mutate(action: () => Promise<void>) {
    setBusy(true);
    setFailure('');
    try {
      await action();
      setSnapshot(undefined);
      setRevision((value) => value + 1);
    } catch (error) {
      setFailure(t(`files.errors.${error instanceof FilesError ? error.code : 'unavailable'}`));
    } finally {
      setBusy(false);
    }
  }
  const manage = (
    <Action
      size="sm"
      variant="quiet"
      onPress={() => {
        setCompactOpen(false);
        setManaging(true);
      }}
    >
      {t('files.navigation.manage')}
    </Action>
  );
  const rowClassName = 'flex min-h-control-sm min-w-0 items-center gap-1 rounded-control px-2 py-1';
  const links = (
    <>
      {failure ? (
        <p role="alert" className="text-danger">
          {failure}
          <Action variant="quiet" onPress={() => setRevision((value) => value + 1)}>
            {t('files.refresh')}
          </Action>
        </p>
      ) : null}
      {snapshot?.items.length === 0 ? (
        <p className="text-xs text-ink-muted">{t('files.navigation.emptyPins')}</p>
      ) : null}
      {compact && !snapshot && !failure ? <p role="status">{t('files.loading')}</p> : null}
      <ul className="space-y-1">
        {snapshot?.items.map((pin) => {
          const name = label(pin);
          const current = pin.targetKind === 'folder' && pin.targetId === currentParent;
          const rowLabel = pin.available
            ? name
            : name + ' · ' + t('files.navigation.unavailablePin');
          return (
            <li key={pin.id}>
              {pin.available ? (
                <a
                  className={`${rowClassName} ${current ? 'bg-brand-soft font-semibold text-brand' : 'hover:bg-surface-muted'}`}
                  href={nav.pinHref(pin)}
                  target={pin.targetKind === 'shortcut' ? '_blank' : undefined}
                  rel={pin.targetKind === 'shortcut' ? 'noopener noreferrer' : undefined}
                  aria-current={current ? 'page' : undefined}
                  title={rowLabel}
                  onClick={(event) => {
                    if (
                      event.ctrlKey ||
                      event.metaKey ||
                      event.shiftKey ||
                      event.altKey ||
                      event.button !== 0
                    )
                      return;
                    if (pin.targetKind === 'folder') {
                      event.preventDefault();
                      files.openFolder(pin.targetId);
                    }
                    setCompactOpen(false);
                    onNavigate?.();
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{rowLabel}</span>
                  {pin.locked ? <span className="shrink-0">🔒</span> : null}
                </a>
              ) : (
                <span className={`${rowClassName} text-ink-muted`} title={rowLabel}>
                  <span className="min-w-0 truncate">{rowLabel}</span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
  return (
    <>
      {compact ? (
        <div className="flex justify-center">
          <PopoverCard
            title={t('files.navigation.pins')}
            triggerLabel={t('files.navigation.pins')}
            triggerIcon={<PinIcon className="size-5" aria-hidden="true" />}
            closeLabel={t('files.close')}
            isOpen={compactOpen}
            onOpenChange={setCompactOpen}
            size="comfortable"
            headerAction={manage}
          >
            {links}
          </PopoverCard>
        </div>
      ) : (
        <section className="space-y-1 px-2 text-sm" aria-label={t('files.navigation.pins')}>
          <div className="flex flex-wrap items-center justify-between gap-1 ps-2">
            <h2 className="text-xs font-semibold text-ink-muted">{t('files.navigation.pins')}</h2>
            {manage}
          </div>
          {links}
        </section>
      )}
      {managing ? (
        <DialogSurface
          triggerLabel={t('files.navigation.manage')}
          title={t('files.navigation.manage')}
          description={t('files.navigation.pinHint')}
          cancelLabel={t('files.cancel')}
          confirmLabel={t('files.close')}
          isOpen
          onOpenChange={(open) => {
            if (!open) setManaging(false);
          }}
          confirmDisabled={busy}
          onConfirm={() => {
            setManaging(false);
          }}
        >
          <div className="space-y-3">
            {failure ? (
              <p role="alert" className="text-danger">
                {failure}
              </p>
            ) : null}
            {snapshot?.metadataLimited ? (
              <p role="alert">{t('files.navigation.metadataLimited')}</p>
            ) : null}
            <Action
              variant="secondary"
              disabled={busy}
              onPress={() => setRevision((value) => value + 1)}
            >
              {t('files.refresh')}
            </Action>
            {snapshot?.items.map((pin, index) => (
              <div
                key={pin.id}
                className="flex flex-wrap items-center gap-2 border-b border-border py-3"
              >
                <span className="min-w-0 flex-1 break-words">{label(pin)}</span>
                {(['up', 'down'] as const).map((direction) => (
                  <Action
                    key={direction}
                    size="sm"
                    variant="secondary"
                    disabled={
                      busy ||
                      (direction === 'up' ? index === 0 : index === snapshot.items.length - 1)
                    }
                    onPress={() => {
                      const ids = snapshot.items.map((item) => item.id),
                        target = index + (direction === 'up' ? -1 : 1);
                      [ids[index], ids[target]] = [ids[target]!, ids[index]!];
                      void mutate(() => nav.reorderPins(snapshot, ids));
                    }}
                  >
                    {t(`files.navigation.${direction}`)}
                  </Action>
                ))}
                <Action
                  variant="quiet"
                  size="sm"
                  disabled={busy}
                  onPress={() => {
                    void mutate(() => nav.removePin(snapshot, pin.id));
                  }}
                >
                  {t('files.navigation.unpin')}
                </Action>
              </div>
            ))}
          </div>
        </DialogSurface>
      ) : null}
    </>
  );
}

export function PinDialog({
  target,
  onClose,
  onChanged,
}: {
  target: PinTarget;
  onClose: () => void;
  onChanged: () => void;
}) {
  const nav = useFileNavigation(),
    { t } = useFrontendTranslation();
  const [snapshot, setSnapshot] = useState<PinListing>(),
    [failure, setFailure] = useState(''),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void nav
      .pins(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setSnapshot(value);
          setFailure('');
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setFailure(t(`files.errors.${error instanceof FilesError ? error.code : 'unavailable'}`));
      });
    return () => controller.abort();
  }, [nav, revision, t]);
  return (
    <DialogSurface
      triggerLabel={t('files.navigation.pin')}
      title={t('files.navigation.pin')}
      description={t('files.navigation.pinHint')}
      cancelLabel={t('files.cancel')}
      confirmLabel={t('files.navigation.pin')}
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      confirmDisabled={!snapshot || snapshot.items.length >= snapshot.limit}
      failureMessage={failure}
      onConfirm={async () => {
        if (!snapshot) return;
        setFailure('');
        try {
          await nav.addPin(snapshot, target);
          onChanged();
        } catch (error) {
          setFailure(t(`files.errors.${error instanceof FilesError ? error.code : 'unavailable'}`));
          throw error;
        }
      }}
    >
      <div className="space-y-3">
        {snapshot ? (
          <p>
            {snapshot.items.length} / {snapshot.limit}
          </p>
        ) : null}
        {failure && !snapshot ? (
          <p role="alert" className="text-danger">
            {failure}
          </p>
        ) : null}
        <Action
          variant="secondary"
          onPress={() => {
            setSnapshot(undefined);
            setFailure('');
            setRevision((value) => value + 1);
          }}
        >
          {t('files.refresh')}
        </Action>
      </div>
    </DialogSurface>
  );
}
