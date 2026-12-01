'use client';
import { useEffect, useRef, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { SelectField } from '@neocloud/ui-adapter/form-field';
import { DialogSurface } from '@neocloud/ui-adapter/overlays';
import { useFiles } from '../../../src/files/runtime';
import { FilesError, type FileEntry } from '../../../src/files/model';
import {
  initialShareAudience,
  readOnlySharePermissions,
  shareAudienceValid,
  sharePermissionsValid,
  type SharePermissions,
} from '../../../src/files/sharing';
import type {
  AudienceTarget,
  EffectiveFileAccess,
  FileAccessDetail,
  FileAccessPolicy,
} from '../../../src/files/access';
import { AudienceTargetPicker, PermissionOverride, ShareAudienceFields } from './audience-fields';

export function FileAccessDialog({
  entry,
  onClose,
  onSaved,
}: {
  entry: FileEntry;
  onClose: () => void;
  onSaved: () => void;
}) {
  const port = useFiles(),
    { t } = useFrontendTranslation();
  const [detail, setDetail] = useState<FileAccessDetail>(),
    [draft, setDraft] = useState<FileAccessPolicy | null>(null),
    [failure, setFailure] = useState(''),
    [draftReplaced, setDraftReplaced] = useState(false),
    [reading, setReading] = useState(true),
    [saving, setSaving] = useState(false),
    [load, setLoad] = useState({ replaceDraft: false });
  const [shareId, setShareId] = useState(''),
    [viewerKind, setViewerKind] = useState('anonymous'),
    [account, setAccount] = useState<AudienceTarget>(),
    [effective, setEffective] = useState<EffectiveFileAccess>(),
    [previewing, setPreviewing] = useState(false),
    [previewError, setPreviewError] = useState('');
  const [loadError, setLoadError] = useState('');
  const lifetime = useRef<AbortController | null>(null);
  const previewRequest = useRef<AbortController>(null);
  const saveInFlight = useRef(false);
  const errorText = (error: unknown) =>
    t(
      error instanceof FilesError && error.code === 'conflict'
        ? 'files.access.draftConflict'
        : 'files.errors.' + (error instanceof FilesError ? error.code : 'unavailable'),
    );
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void port.access
      .read(entry.id, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setDetail(value);
        setDraft(value.policy);
        setShareId((id) =>
          value.shares.some((share) => share.id === id) ? id : (value.shares[0]?.id ?? ''),
        );
        setEffective(undefined);
        setDraftReplaced(load.replaceDraft);
        setLoadError('');
        setFailure('');
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setLoadError(error instanceof FilesError ? error.code : 'unavailable');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setReading(false);
          setPreviewing(false);
        }
      });
    return () => {
      controller.abort();
      lifetime.current = null;
      previewRequest.current?.abort();
      previewRequest.current = null;
    };
  }, [entry.id, port, load]);

  const clearPreview = () => {
    previewRequest.current?.abort();
    previewRequest.current = null;
    setPreviewing(false);
    setEffective(undefined);
    setPreviewError('');
  };
  const readLatest = (replaceDraft: boolean) => {
    const controller = lifetime.current;
    if (reading || saveInFlight.current || !controller || controller.signal.aborted) return;
    controller.abort();
    clearPreview();
    setReading(true);
    setDraftReplaced(false);
    setLoadError('');
    setLoad({ replaceDraft });
  };
  const preview = async () => {
    if (
      reading ||
      saveInFlight.current ||
      previewRequest.current ||
      lifetime.current?.signal.aborted
    )
      return;
    const controller = new AbortController();
    previewRequest.current = controller;
    setPreviewing(true);
    setEffective(undefined);
    setPreviewError('');
    try {
      const value = await port.access.preview(
        entry.id,
        shareId,
        viewerKind === 'account' ? (account?.id ?? '') : '',
        controller.signal,
      );
      if (!controller.signal.aborted) setEffective(value);
    } catch (error) {
      if (!controller.signal.aborted) setPreviewError(errorText(error));
    } finally {
      if (previewRequest.current === controller) {
        previewRequest.current = null;
        setPreviewing(false);
      }
    }
  };
  const draftValid =
    draft === null ||
    ((!Object.values(draft.default).some(Boolean) || sharePermissionsValid(draft.default)) &&
      shareAudienceValid(draft.audience));
  const rights = (permissions: SharePermissions) => (
    <ul className="flex flex-wrap gap-2 text-sm">
      {(Object.keys(permissions) as (keyof SharePermissions)[])
        .filter((key) => permissions[key])
        .map((key) => (
          <li className="rounded-control bg-canvas px-2 py-1" key={key}>
            {t('files.collaboration.rights.' + key)}
          </li>
        ))}
      {!Object.values(permissions).some(Boolean) ? <li>{t('files.access.none')}</li> : null}
    </ul>
  );
  return (
    <DialogSurface
      triggerLabel={t('files.access.title')}
      title={t('files.access.title')}
      description={detail?.entry.name ?? entry.name}
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      cancelLabel={t('files.cancel')}
      confirmLabel={t('files.access.save')}
      confirmDisabled={!detail || reading || !draftValid}
      onConfirm={async () => {
        if (!detail) throw new FilesError('unavailable');
        if (reading || lifetime.current?.signal.aborted) throw new FilesError('canceled');
        saveInFlight.current = true;
        setSaving(true);
        setFailure('');
        setLoadError('');
        setDraftReplaced(false);
        try {
          await port.access.update(entry.id, { revision: detail.revision, policy: draft });
          onSaved();
        } catch (error) {
          setFailure(errorText(error));
          throw error;
        } finally {
          saveInFlight.current = false;
          setSaving(false);
        }
      }}
    >
      <div className="min-w-0 space-y-4">
        {failure || loadError ? (
          <p role="alert" className="text-sm text-danger">
            {loadError ? t('files.errors.' + loadError) : failure}
          </p>
        ) : null}
        {reading ? <p role="status">{t('files.access.loading')}</p> : null}
        {!detail && !reading ? (
          <Action variant="secondary" onPress={() => readLatest(false)}>
            {t('files.access.retry')}
          </Action>
        ) : null}
        {detail ? (
          <fieldset disabled={reading || saving} className="min-w-0 space-y-4">
            <p className="text-sm text-ink-muted">{t('files.access.itemHint')}</p>
            <SelectField
              label={t('files.access.mode')}
              value={draft === null ? 'inherit' : 'independent'}
              onValueChange={(mode) =>
                setDraft(
                  mode === 'inherit'
                    ? null
                    : {
                        default: { ...readOnlySharePermissions },
                        audience: initialShareAudience(),
                      },
                )
              }
              options={[
                { value: 'inherit', label: t('files.access.inherited') },
                { value: 'independent', label: t('files.access.independent') },
              ]}
            />
            <p className="text-sm text-ink-muted">
              {detail.inheritedFrom
                ? t('files.access.source', { name: detail.inheritedFrom.name })
                : t('files.access.linkDefault')}
            </p>
            {draft ? (
              <>
                <PermissionOverride
                  label={t('files.access.base')}
                  value={draft.default}
                  onChange={(permissions) => {
                    if (permissions) setDraft({ ...draft, default: permissions });
                  }}
                  allowInherit={false}
                  rootKind={entry.kind === 'file' ? 'file' : 'folder'}
                  policyScope="entry"
                />
                <ShareAudienceFields
                  value={draft.audience}
                  onChange={(audience) => setDraft({ ...draft, audience })}
                  rootKind={entry.kind === 'file' ? 'file' : 'folder'}
                  policyScope="entry"
                />
              </>
            ) : (
              <p className="text-sm text-ink-muted">{t('files.access.inheritHint')}</p>
            )}
            <Action variant="quiet" disabled={reading || saving} onPress={() => readLatest(true)}>
              {t('files.access.latest')}
            </Action>
            {draftReplaced ? (
              <p role="status" className="text-sm">
                {t('files.access.latestRead')}
              </p>
            ) : null}
            <section
              className="space-y-3 border-t border-border pt-4"
              aria-label={t('files.access.preview')}
            >
              <h3 className="font-semibold">{t('files.access.preview')}</h3>
              <p className="text-sm text-ink-muted">{t('files.access.previewHint')}</p>
              {detail.shares.length ? (
                <>
                  <SelectField
                    label={t('files.access.share')}
                    value={shareId}
                    onValueChange={(id) => {
                      setShareId(id);
                      clearPreview();
                    }}
                    options={detail.shares.map((share) => ({
                      value: share.id,
                      label: share.title || share.rootName,
                    }))}
                  />
                  <SelectField
                    label={t('files.access.previewAs')}
                    value={viewerKind}
                    onValueChange={(kind) => {
                      setViewerKind(kind);
                      setAccount(undefined);
                      clearPreview();
                    }}
                    options={[
                      { value: 'anonymous', label: t('files.access.anonymousViewer') },
                      { value: 'account', label: t('files.access.accountViewer') },
                    ]}
                  />
                  {viewerKind === 'account' ? (
                    <>
                      <AudienceTargetPicker
                        kind="account"
                        onSelect={(_, target) => {
                          setAccount(target);
                          clearPreview();
                        }}
                      />
                      <p className="text-sm">
                        {account ? account.label : t('files.access.previewAccount')}
                      </p>
                    </>
                  ) : null}
                  <Action
                    variant="secondary"
                    disabled={previewing || !shareId || (viewerKind === 'account' && !account)}
                    onPress={() => void preview()}
                  >
                    {t('files.access.preview')}
                  </Action>
                  {previewError ? (
                    <p role="alert" className="text-sm text-danger">
                      {previewError}
                    </p>
                  ) : null}
                  {effective ? (
                    <div role="status" className="space-y-2">
                      <p className="text-sm font-semibold">{t('files.access.effective')}</p>
                      {rights(effective.permissions)}
                      {effective.discoverable !== undefined ? (
                        <p className="text-sm">
                          {t(
                            effective.discoverable
                              ? 'files.access.visibleInShare'
                              : 'files.access.hiddenInShare',
                          )}
                        </p>
                      ) : null}
                      <p className="text-sm">
                        {effective.source
                          ? t('files.access.fromEntry', { name: effective.source.name })
                          : t('files.access.fromLink')}
                      </p>
                      <p className="text-sm">
                        {t('files.access.reason', {
                          reason: t('files.access.reasons.' + effective.reason),
                        })}
                      </p>
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="text-sm text-ink-muted">{t('files.access.noShares')}</p>
              )}
            </section>
          </fieldset>
        ) : null}
      </div>
    </DialogSurface>
  );
}
