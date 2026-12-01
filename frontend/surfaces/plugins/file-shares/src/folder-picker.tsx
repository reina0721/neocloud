'use client';
import { useEffect, useRef, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { usePublicFiles } from '../../../src/files/runtime';
import {
  FilesError,
  type FilesErrorCode,
  type PublicFileEntry,
  type PublicFileListing,
  type PublicFilesPort,
} from '../../../src/files/model';
import { initialPublicQuery } from './public-entry';

type PublicFolderRequest = Readonly<{ parent: string; page: number }>;
export type PublicFolderRead = Readonly<{ request: PublicFolderRequest; port: PublicFilesPort }>;

export function PublicFolderPicker({
  root,
  request,
  onRequestChange,
  onReady,
}: Readonly<{
  root: PublicFileEntry;
  request: PublicFolderRequest;
  onRequestChange(next: PublicFolderRequest): void;
  onReady(read: PublicFolderRead | undefined): void;
}>) {
  const port = usePublicFiles(),
    { t } = useFrontendTranslation();
  const [settled, setSettled] = useState<
    PublicFolderRead & ({ listing: PublicFileListing } | { failure: FilesErrorCode })
  >();
  const pending = useRef<AbortController>(null);
  const result = settled?.request === request && settled.port === port ? settled : undefined;
  const listing = result && 'listing' in result ? result.listing : undefined;
  const failure = result && 'failure' in result ? result.failure : undefined;
  const { parent, page } = request;
  useEffect(() => {
    const controller = new AbortController();
    pending.current = controller;
    onReady(undefined);
    void port
      .destinationEntries({ ...initialPublicQuery, ...request }, controller.signal)
      .then((listing) => {
        if (controller.signal.aborted) return;
        if (listing.breadcrumbs.at(-1)?.id !== request.parent || listing.page !== request.page)
          throw new FilesError('unavailable');
        setSettled({ request, port, listing });
        if (listing.permissions.create) onReady({ request, port });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setSettled({
          request,
          port,
          failure: error instanceof FilesError ? error.code : 'unavailable',
        });
      });
    return () => {
      controller.abort();
      if (pending.current === controller) pending.current = null;
    };
  }, [port, request, onReady]);

  function read(next: PublicFolderRequest) {
    pending.current?.abort();
    onRequestChange(next);
  }
  function browse(id: string) {
    if (id !== parent || page !== 1) read({ parent: id, page: 1 });
  }
  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold">{t('publicFiles.collaboration.destination')}</p>
      <nav aria-label={t('publicFiles.path')} className="flex flex-wrap gap-2">
        <Action variant="quiet" onPress={() => browse(root.id)}>
          {root.name}
        </Action>
        {listing?.breadcrumbs
          .filter((entry) => entry.id !== root.id)
          .map((entry) => (
            <Action key={entry.id} variant="quiet" onPress={() => browse(entry.id)}>
              {entry.name}
            </Action>
          ))}
      </nav>
      {failure ? (
        <p role="alert" className="text-danger">
          {t(`publicFiles.errors.${failure}`)}
        </p>
      ) : null}
      {!listing && !failure ? (
        <p role="status">{t('publicFiles.collaboration.folderLoading')}</p>
      ) : null}
      {listing && !listing.permissions.create ? (
        <p className="text-sm text-ink-muted">{t('publicFiles.access.noCreate')}</p>
      ) : null}
      {listing?.items
        .filter((entry) => entry.kind === 'folder')
        .map((entry) => (
          <Action key={entry.id} variant="secondary" onPress={() => browse(entry.id)}>
            {entry.name}
          </Action>
        ))}
      {listing && !listing.items.some((entry) => entry.kind === 'folder') ? (
        <p className="text-sm text-ink-muted">{t('publicFiles.collaboration.folderEmpty')}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Action
          variant="quiet"
          disabled={page === 1}
          onPress={() => read({ parent, page: page - 1 })}
        >
          {t('publicFiles.collaboration.previous')}
        </Action>
        <Action
          variant="quiet"
          disabled={!listing || page * listing.pageSize >= listing.total}
          onPress={() => read({ parent, page: page + 1 })}
        >
          {t('publicFiles.collaboration.next')}
        </Action>
        <Action variant="quiet" onPress={() => read({ parent, page })}>
          {t('publicFiles.collaboration.refreshFolders')}
        </Action>
      </div>
    </div>
  );
}
