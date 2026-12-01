'use client';
import { useEffect, useRef, useState } from 'react';
import { formatNumber, useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { TextField, TextAreaField } from '@neocloud/ui-adapter/form-field';
import { DialogSurface } from '@neocloud/ui-adapter/overlays';
import { Download } from '../../../src/files/icons';
import { FileMedia, usePublicFiles } from '../../../src/files/runtime';
import { FilesError, type FilesErrorCode, type PublicFileEntry } from '../../../src/files/model';
import type { PublicText } from '../../../src/files/sharing';
import { publicMediaEntry, publicTextEntry } from './public-entry';

const utf8 = new TextEncoder();

export function PublicCreateDialog({
  kind,
  parent,
  maxWriteBytes,
  onClose,
  onSaved,
}: Readonly<{
  kind: 'folder' | 'text' | 'markdown';
  parent: string;
  maxWriteBytes: number;
  onClose(): void;
  onSaved(): void;
}>) {
  const port = usePublicFiles(),
    { t, locale } = useFrontendTranslation();
  const [name, setName] = useState(''),
    [text, setText] = useState(''),
    [clientKey] = useState(() => port.newClientKey()),
    [failure, setFailure] = useState('');
  const draftBytes = kind === 'folder' ? 0 : utf8.encode(text).byteLength;
  const tooLarge = draftBytes > maxWriteBytes;
  const limit = formatNumber(locale, maxWriteBytes);
  const title = t(
    `publicFiles.collaboration.${kind === 'folder' ? 'newFolder' : kind === 'text' ? 'newText' : 'newMarkdown'}`,
  );
  return (
    <DialogSurface
      triggerLabel={title}
      title={title}
      description={t('publicFiles.collaboration.scopeHint')}
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      cancelLabel={t('publicFiles.collaboration.cancel')}
      confirmLabel={t('publicFiles.collaboration.save')}
      confirmDisabled={!name.trim() || tooLarge}
      failureMessage={failure}
      onConfirm={async () => {
        if (tooLarge) throw new FilesError('large');
        try {
          if (kind === 'folder') await port.createFolder(parent, name);
          else await port.createText({ parentId: parent, name, text, clientKey });
          onSaved();
        } catch (error) {
          setFailure(
            t(`publicFiles.errors.${error instanceof FilesError ? error.code : 'unavailable'}`),
          );
          throw error;
        }
      }}
    >
      <div className="space-y-4">
        <TextField
          label={t('publicFiles.collaboration.name')}
          value={name}
          {...(kind === 'folder'
            ? {}
            : { placeholder: kind === 'markdown' ? 'notes.md' : 'notes.txt' })}
          onChange={(event) => setName(event.target.value)}
        />
        {kind !== 'folder' ? (
          <TextAreaField
            label={t('publicFiles.collaboration.text')}
            value={text}
            rows={10}
            hint={t('publicFiles.collaboration.textWriteLimit', { limit })}
            {...(tooLarge
              ? {
                  error: t('publicFiles.collaboration.textWriteTooLarge', {
                    bytes: formatNumber(locale, draftBytes),
                    limit,
                  }),
                }
              : {})}
            onChange={(event) => setText(event.target.value)}
          />
        ) : null}
      </div>
    </DialogSurface>
  );
}

export function PublicPreviewDialog({
  entry,
  edit,
  maxPreviewBytes,
  maxWriteBytes,
  onClose,
  onSaved,
}: Readonly<{
  entry: PublicFileEntry;
  edit: boolean;
  maxPreviewBytes: number;
  maxWriteBytes: number;
  onClose(): void;
  onSaved(): void;
}>) {
  const port = usePublicFiles(),
    { t, locale } = useFrontendTranslation();
  const textEntry = publicTextEntry(entry);
  const mediaEntry = !textEntry && publicMediaEntry(entry);
  const canDownload = !edit && mediaEntry && entry.permissions.download;
  const [content, setContent] = useState<{
    latest: PublicText;
    draft: { text: string; revision: number };
  }>();
  const [loading, setLoading] = useState(textEntry),
    [saving, setSaving] = useState(false),
    [failure, setFailure] = useState<{ operation: 'read' | 'save'; code: FilesErrorCode }>(),
    [readAttempt, setReadAttempt] = useState(0);
  const [downloadState, setDownloadState] = useState<
    'starting' | 'requested' | { failure: FilesErrorCode }
  >();
  const downloadPending = useRef(false);
  const downloadFailure = typeof downloadState === 'object' ? downloadState.failure : undefined;
  const active = useRef(false);
  useEffect(() => {
    if (!textEntry) return;
    const controller = new AbortController();
    void port
      .readText(entry, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setContent((previous) => ({
          latest: result,
          draft:
            previous && previous.draft.text !== previous.latest.text
              ? previous.draft
              : { text: result.text, revision: result.entry.contentRevision },
        }));
        setFailure(undefined);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setFailure({
            operation: 'read',
            code: error instanceof FilesError ? error.code : 'unavailable',
          });
      })
      .finally(() => {
        if (controller.signal.aborted) return;
        active.current = false;
        setLoading(false);
      });
    return () => controller.abort();
  }, [port, entry, readAttempt, textEntry]);

  const requiresRead = failure?.operation === 'read' || failure?.code === 'conflict';
  const draftBytes = edit && textEntry && content ? utf8.encode(content.draft.text).byteLength : 0;
  const tooLarge = draftBytes > maxWriteBytes;
  const limit = formatNumber(locale, maxWriteBytes);
  const comparison =
    edit && content && content.latest.entry.contentRevision !== content.draft.revision
      ? content.latest
      : undefined;
  const title = t(`publicFiles.collaboration.${edit ? 'edit' : 'preview'}`);
  const readLatest = () => {
    if (active.current || loading) return;
    active.current = true;
    setFailure(undefined);
    setLoading(true);
    setReadAttempt((attempt) => attempt + 1);
  };
  const save = async () => {
    if (active.current || loading || requiresRead || !content) throw new FilesError('canceled');
    if (tooLarge) throw new FilesError('large');
    active.current = true;
    setSaving(true);
    setFailure(undefined);
    try {
      await port.replaceText(content.latest.entry, content.draft.text);
      onSaved();
    } catch (error) {
      setFailure({
        operation: 'save',
        code: error instanceof FilesError ? error.code : 'unavailable',
      });
      throw error;
    } finally {
      active.current = false;
      setSaving(false);
    }
  };
  const download = async () => {
    if (!canDownload || downloadPending.current) return;
    downloadPending.current = true;
    setDownloadState('starting');
    try {
      await port.download(entry);
      setDownloadState('requested');
    } catch (error) {
      setDownloadState({ failure: error instanceof FilesError ? error.code : 'unavailable' });
    } finally {
      downloadPending.current = false;
    }
  };
  return (
    <DialogSurface
      triggerLabel={title}
      title={title}
      description={entry.name}
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      cancelLabel={t('publicFiles.collaboration.close')}
      headerAction={
        canDownload ? (
          <Action
            variant="quiet"
            size="sm"
            leadingIcon={<Download className="size-4" />}
            loading={downloadState === 'starting'}
            onPress={() => void download()}
          >
            {t(
              downloadFailure
                ? 'publicFiles.collaboration.retryDownload'
                : 'publicFiles.collaboration.downloadOriginal',
            )}
          </Action>
        ) : null
      }
      {...(edit && textEntry
        ? {
            confirmLabel: t(
              comparison
                ? 'publicFiles.collaboration.replaceLatest'
                : 'publicFiles.collaboration.save',
            ),
            confirmDisabled: loading || saving || requiresRead || !content || tooLarge,
            onConfirm: save,
          }
        : {})}
    >
      <div className="space-y-4">
        {canDownload && downloadFailure ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-danger">
              {t('publicFiles.collaboration.downloadFailed', {
                reason: t(`publicFiles.errors.${downloadFailure}`),
              })}
            </p>
            {downloadFailure === 'unauthenticated' ? (
              <a href={port.signInHref()} className="text-sm text-brand underline">
                {t('publicFiles.access.signIn')}
              </a>
            ) : null}
            {downloadFailure === 'locked' ? (
              <p className="text-sm text-ink-muted">
                {t('publicFiles.collaboration.downloadUnlock')}
              </p>
            ) : null}
          </div>
        ) : null}
        {canDownload && downloadState === 'requested' ? (
          <p role="status" className="text-sm text-ink-muted">
            {t('publicFiles.collaboration.downloadRequested')}
          </p>
        ) : null}
        {failure ? (
          <p role="alert" className="text-danger">
            {t(
              failure.code === 'conflict'
                ? 'publicFiles.collaboration.textConflict'
                : `publicFiles.errors.${failure.code}`,
            )}
          </p>
        ) : null}
        {loading ? <p role="status">{t('publicFiles.collaboration.loadingText')}</p> : null}
        {textEntry ? (
          !content ? null : edit ? (
            <TextAreaField
              label={t('publicFiles.collaboration.text')}
              value={content.draft.text}
              disabled={loading || saving}
              rows={14}
              hint={t('publicFiles.collaboration.textWriteLimit', { limit })}
              {...(tooLarge
                ? {
                    error: t('publicFiles.collaboration.textWriteTooLarge', {
                      bytes: formatNumber(locale, draftBytes),
                      limit,
                    }),
                  }
                : {})}
              onChange={(event) => {
                const text = event.target.value;
                if (active.current) return;
                setContent((value) => value && { ...value, draft: { ...value.draft, text } });
              }}
            />
          ) : (
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-control bg-surface-muted p-4 text-sm">
              {content.latest.text || t('publicFiles.collaboration.emptyPreview')}
            </pre>
          )
        ) : mediaEntry ? (
          <FileMedia
            entry={entry}
            mode="preview"
            maxBytes={maxPreviewBytes}
            labels={{
              loading: t('publicFiles.collaboration.mediaLoading'),
              unsupported: t('publicFiles.collaboration.mediaUnsupported'),
              tooLarge: t(
                canDownload && !downloadFailure
                  ? 'publicFiles.collaboration.mediaTooLargeDownload'
                  : 'publicFiles.collaboration.mediaTooLarge',
              ),
              retry: t('publicFiles.collaboration.retry'),
            }}
          />
        ) : (
          <p>{t('publicFiles.collaboration.previewUnavailable')}</p>
        )}
        {textEntry ? (
          <Action variant="quiet" disabled={loading || saving} onPress={readLatest}>
            {t(
              !content && failure
                ? 'publicFiles.collaboration.retry'
                : edit
                  ? 'publicFiles.collaboration.readLatest'
                  : 'publicFiles.refresh',
            )}
          </Action>
        ) : null}
        {comparison && !loading && !requiresRead ? (
          <section className="space-y-2" aria-label={t('publicFiles.collaboration.latestText')}>
            <p role="status" className="text-sm text-ink-muted">
              {t('publicFiles.collaboration.latestRead')}
            </p>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words bg-surface-muted p-3 text-sm">
              {comparison.text || t('publicFiles.collaboration.emptyPreview')}
            </pre>
          </section>
        ) : null}
      </div>
    </DialogSurface>
  );
}
