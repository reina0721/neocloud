'use client';

import { useCallback, useState } from 'react';
import type { FileIconRuleSet, FileIconRulesView } from '../../../src/files/icon-rules';
import { FilesError, type FilesPort } from '../../../src/files/model';
import { useFiles } from '../../../src/files/runtime';
import { useCatalogRequest } from './use-catalog-request';

type IconRulesDraft = Pick<FileIconRuleSet, 'inherit' | 'items'>;

export type FileIconRulesEditor = Readonly<{
  files: FilesPort;
  view: FileIconRulesView;
  draft?: IconRulesDraft | undefined;
  status?: 'saved' | 'failed' | 'conflict' | undefined;
  conflictRevision?: number | undefined;
  saving?:
    Readonly<{ request: Promise<FileIconRulesView>; observed?: FileIconRulesView }> | undefined;
}>;

export function iconRulesReadDenied(error: unknown) {
  return (
    error instanceof FilesError && (error.code === 'unauthenticated' || error.code === 'forbidden')
  );
}

export function useFileIconRulesEditor(active: boolean) {
  const files = useFiles();
  const [stored, setEditor] = useState<FileIconRulesEditor>();
  const request = useCatalogRequest(
    useCallback(
      async (signal) => {
        try {
          const next = await files.readFileIconRules(signal);
          if (signal.aborted) return;
          setEditor((current) => {
            if (signal.aborted) return current;
            if (current?.files !== files || !next.canSave || !current.view.canSave)
              return { files, view: next };
            if (next.revision < current.view.revision) return current;
            if (current.saving) {
              const observed = current.saving.observed ?? current.view;
              return next.revision > observed.revision
                ? { ...current, saving: { ...current.saving, observed: next } }
                : current;
            }
            if (current.draft)
              return next.revision > current.view.revision
                ? {
                    ...current,
                    status: 'conflict',
                    conflictRevision: Math.max(next.revision, current.conflictRevision ?? 0),
                  }
                : { ...current, view: next };
            return {
              files,
              view: next,
              status: next.revision === current.view.revision ? current.status : undefined,
            };
          });
        } catch (error) {
          if (iconRulesReadDenied(error))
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
  const editor = stored?.files === files ? stored : undefined;

  async function save() {
    if (!editor?.draft || !editor.view.canSave || editor.saving || editor.status === 'conflict')
      return;
    const pending = files.saveFileIconRules({ revision: editor.view.revision, ...editor.draft });
    setEditor((current) =>
      current === editor
        ? { ...current, saving: { request: pending }, status: undefined }
        : current,
    );
    try {
      const next = await pending;
      setEditor((current) => {
        if (current?.saving?.request !== pending) return current;
        const observed = current.saving.observed;
        return observed && observed.revision > next.revision
          ? { files, view: observed }
          : { files, view: next, status: 'saved' };
      });
    } catch (error) {
      const code = error instanceof FilesError ? error.code : 'unavailable';
      setEditor((current) => {
        if (current?.saving?.request !== pending) return current;
        if (code === 'unauthenticated') return undefined;
        return {
          ...current,
          saving: undefined,
          status: code === 'conflict' || current.saving.observed ? 'conflict' : 'failed',
          conflictRevision: current.saving.observed?.revision,
        };
      });
      if (code === 'unauthenticated' || code === 'forbidden') request.refresh();
    }
  }

  return {
    editor,
    setEditor,
    result: request.result,
    refresh: request.refresh,
    dirty: Boolean(editor?.draft),
    saving: Boolean(editor?.saving),
    save,
  };
}

export type FileIconRulesEditorState = ReturnType<typeof useFileIconRulesEditor>;
