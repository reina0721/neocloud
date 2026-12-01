'use client';

import { useCallback, useState } from 'react';
import type { FileApplicationView } from '../../../src/files/file-applications';
import { FilesError, type FilesErrorCode, type FilesPort } from '../../../src/files/model';
import { useFiles } from '../../../src/files/runtime';
import { useCatalogRequest } from './use-catalog-request';

export type FileApplicationsEditor = Readonly<{
  files: FilesPort;
  view: FileApplicationView;
  items: FileApplicationView['items'];
  webApps: FileApplicationView['webApps'];
  defaults: FileApplicationView['defaults'];
  removedDefaults: boolean;
  saved: boolean;
  saving:
    Readonly<{ request: Promise<FileApplicationView>; observed?: FileApplicationView }> | undefined;
  error: FilesErrorCode | undefined;
}>;

export function fileApplicationsEditor(
  files: FilesPort,
  view: FileApplicationView,
): FileApplicationsEditor {
  return {
    files,
    view,
    items: view.items,
    webApps: view.webApps,
    defaults: view.defaults,
    removedDefaults: false,
    saved: false,
    saving: undefined,
    error: undefined,
  };
}

export function hasApplicationDraft({ view, items, webApps, defaults }: FileApplicationsEditor) {
  return (
    JSON.stringify(items) !== JSON.stringify(view.items) ||
    JSON.stringify(webApps) !== JSON.stringify(view.webApps) ||
    JSON.stringify(defaults) !== JSON.stringify(view.defaults)
  );
}

export function lostApplicationAccess(error: unknown) {
  return (
    error instanceof FilesError && (error.code === 'unauthenticated' || error.code === 'forbidden')
  );
}

export function useFileApplicationsEditor(active: boolean) {
  const files = useFiles();
  const [editor, setEditor] = useState<FileApplicationsEditor>();
  const request = useCatalogRequest(
    useCallback(
      async (signal) => {
        try {
          const next = await files.readFileApplications(signal);
          if (signal.aborted) return;
          setEditor((current) => {
            if (signal.aborted) return current;
            if (current?.files !== files || !next.canSave || !current.view.canSave)
              return fileApplicationsEditor(files, next);
            if (next.revision < current.view.revision) return current;
            if (current.saving) {
              const observed = current.saving.observed ?? current.view;
              return next.revision > observed.revision
                ? { ...current, saving: { ...current.saving, observed: next } }
                : current;
            }
            if (hasApplicationDraft(current) || current.error === 'conflict')
              return next.revision > current.view.revision
                ? { ...current, error: 'conflict' }
                : { ...current, view: next };
            return {
              ...fileApplicationsEditor(files, next),
              saved: current.saved && next.revision === current.view.revision,
            };
          });
        } catch (error) {
          if (!signal.aborted && lostApplicationAccess(error))
            setEditor((current) =>
              !signal.aborted && current?.files === files ? undefined : current,
            );
          throw error;
        }
      },
      [files],
    ),
    active,
  );
  const owned = editor?.files === files ? editor : undefined;
  return {
    editor: owned,
    setEditor,
    result: request.result,
    refresh: request.refresh,
    dirty: owned ? hasApplicationDraft(owned) : false,
    saving: Boolean(owned?.saving),
  };
}

export type FileApplicationsEditorState = ReturnType<typeof useFileApplicationsEditor>;
