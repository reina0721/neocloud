'use client';
import { Cloud, RefreshCw, Share2 } from '../../../src/files/icons';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Page, PageHeader, Toolbar } from '@neocloud/surface-foundation/layout';
import { Action } from '@neocloud/ui-adapter/action';
import { IconAction } from '@neocloud/ui-adapter/icon-action';
import { SelectField } from '@neocloud/ui-adapter/form-field';
import { SearchBox } from '@neocloud/ui-adapter/search-box';
import { StateSurface } from '@neocloud/ui-adapter/state-surface';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  FilesError,
  type FileShare,
  type ShareListing,
  type ShareQuery,
  type FilesPort,
} from '../../../src/files/model';
import { useFiles } from '../../../src/files/runtime';
import { fileSearchQueryLimits } from '../../../src/files/search-query-limits.generated';
import { useFileSearchValidation } from '../../../src/files/use-file-search-validation';
import { ShareDetailDrawer, ShareSettingsDialog } from './share-settings-dialog';
import {
  ShareListItem,
  type ShareListAction,
  type ShareListFeedback,
  type ShareReadAction,
} from './share-list-item';
import { ShareStateConfirmation, type ShareStateCommand } from './share-state-confirmation';
import { readShareCatalogQuery, shareCatalogHref } from './share-catalog-query';
import { FileLink } from './file-link';
import { useSearchDraft } from './use-search-draft';

const DirectLinksDialog = lazy(() => import('./direct-links-dialog'));

type ShareViewScope = Readonly<{ port: FilesPort; key: string }>;
type ShareOpening = Readonly<{
  scope: ShareViewScope;
  shareId: string;
  action: ShareReadAction;
  controller: AbortController;
}>;

export function MySharesPage() {
  const port = useFiles(),
    { t, locale } = useFrontendTranslation();
  const router = useRouter();
  const [changingQuery, startQueryChange] = useTransition();
  const params = useSearchParams().toString();
  const query = useMemo(() => readShareCatalogQuery(new URLSearchParams(params)), [params]);
  const [search, setSearch, resetSearch] = useSearchDraft(params, query.search);
  const searchTerm = search.trim();
  const searchValidation = useFileSearchValidation(
    params,
    searchTerm,
    fileSearchQueryLimits.shares,
  );
  const [revision, setRevision] = useState(0);
  const key = shareCatalogHref('', query) + ':' + revision + ':' + locale;
  const shareScope = useMemo<ShareViewScope>(() => ({ port, key }), [port, key]);
  const [result, setResult] = useState<{
    port: FilesPort;
    key: string;
    listing?: ShareListing;
    failure?: string;
  }>();
  const current =
    !changingQuery && result?.port === port && result.key === key ? result : undefined;
  const listing = current?.listing,
    failure = current?.failure;
  const loading = !current;
  const [feedback, setFeedback] = useState<ShareListFeedback & { scope: ShareViewScope }>();
  const [opening, setOpening] = useState<ShareOpening>();
  const readRequest = useRef<ShareOpening | null>(null);
  const feedbackIntent = useRef(0);
  const copyPending = useRef(false);
  const [copying, setCopying] = useState(false);
  const [directLinks, setDirectLinks] = useState(false);
  const [opened, setOpened] = useState<
    Readonly<{
      scope: ShareViewScope;
      share: FileShare;
      action: ShareReadAction;
      refreshOnClose: boolean;
    }>
  >();
  const dialog = !changingQuery && opened?.scope === shareScope ? opened : undefined;
  const [confirmation, setConfirmation] = useState<ShareStateCommand>();
  const errorText = (error: unknown) =>
    t(`files.errors.${error instanceof FilesError ? error.code : 'unavailable'}`);
  const cancelOpening = useCallback(() => {
    readRequest.current?.controller.abort();
    readRequest.current = null;
    setOpening(undefined);
  }, []);
  useEffect(
    () => () => {
      const request = readRequest.current;
      if (request?.scope !== shareScope) return;
      readRequest.current = null;
      request.controller.abort();
    },
    [shareScope],
  );
  const refresh = () => {
    cancelOpening();
    setFeedback(undefined);
    setRevision((value) => value + 1);
  };
  const filter = (patch: Partial<ShareQuery>) => {
    cancelOpening();
    setFeedback(undefined);
    resetSearch();
    searchValidation.reset();
    const next = { ...query, ...patch, page: patch.page ?? 1 };
    const path = port.destinationHref('shares');
    if (shareCatalogHref(path, next) === shareCatalogHref(path, query))
      setRevision((value) => value + 1);
    else startQueryChange(() => router.push(shareCatalogHref(path, next), { scroll: false }));
  };
  useEffect(() => {
    const controller = new AbortController();
    void port.shares(query, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setResult({ port, key, listing: value });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setResult({
            port,
            key,
            failure: t(`files.errors.${error instanceof FilesError ? error.code : 'unavailable'}`),
          });
      },
    );
    return () => controller.abort();
  }, [port, query, key, t]);

  const act = (action: ShareListAction, share: FileShare) => {
    const previousRequest = readRequest.current;
    if (
      previousRequest?.scope === shareScope &&
      previousRequest.shareId === share.id &&
      previousRequest.action === action
    )
      return;
    if (action === 'copy' && copyPending.current) return;
    const intent = ++feedbackIntent.current;
    cancelOpening();
    if (action === 'copy') {
      copyPending.current = true;
      setCopying(true);
      setFeedback(undefined);
      const report = (message: string, error: boolean) => {
        if (feedbackIntent.current === intent)
          setFeedback({ scope: shareScope, shareId: share.id, error, message });
      };
      void port
        .copyShareLink(share.token)
        .then(
          () => report(t('files.linkCopied'), false),
          (error: unknown) => report(errorText(error), true),
        )
        .finally(() => {
          copyPending.current = false;
          setCopying(false);
        });
      return;
    }
    setFeedback(undefined);
    if (action === 'details' || action === 'settings') {
      const controller = new AbortController();
      const request: ShareOpening = { scope: shareScope, shareId: share.id, action, controller };
      readRequest.current = request;
      setOpening(request);
      void port
        .readShare(share.id, controller.signal)
        .then((value) => {
          if (readRequest.current !== request || controller.signal.aborted) return;
          if (value.id !== share.id || value.revision < share.revision)
            throw new FilesError('unavailable');
          setOpened({
            scope: shareScope,
            action,
            share: value,
            refreshOnClose:
              value.revision !== share.revision ||
              value.status !== share.status ||
              value.name !== share.name,
          });
        })
        .catch((error: unknown) => {
          if (readRequest.current === request && !controller.signal.aborted)
            setFeedback({
              scope: shareScope,
              shareId: share.id,
              error: true,
              message: errorText(error),
              retry: action,
            });
        })
        .finally(() => {
          if (readRequest.current === request) {
            readRequest.current = null;
            setOpening(undefined);
          }
        });
      return;
    }
    setConfirmation(
      action === 'revoke'
        ? { kind: 'revoke', share }
        : { kind: 'state', share, enabled: action === 'resume' },
    );
  };
  const hasFilters = Boolean(query.search || query.state);
  const outOfRange = Boolean(listing?.total && !listing.items.length && query.page > 1);
  const closeDialog = () => {
    setOpened(undefined);
    if (dialog?.action === 'details' && dialog.refreshOnClose) refresh();
  };
  return (
    <>
      {directLinks ? (
        <Suspense>
          <DirectLinksDialog onClose={() => setDirectLinks(false)} />
        </Suspense>
      ) : null}
      <Page>
        <PageHeader
          title={t('files.myShares')}
          description={t('files.collaboration.managementHint')}
          actions={
            <>
              <IconAction label={t('files.refresh')} disabled={loading} onPress={refresh} tooltip>
                <RefreshCw className="size-5" aria-hidden="true" />
              </IconAction>
              <Action
                variant="quiet"
                onPress={() => {
                  cancelOpening();
                  setDirectLinks(true);
                }}
              >
                {t('files.directLinks.manage')}
              </Action>
              <FileLink
                target="files"
                className="inline-flex min-h-control items-center gap-2 rounded-action bg-brand px-5 text-sm font-medium text-on-brand outline-none hover:bg-brand-strong focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Share2 className="size-4" aria-hidden="true" />
                {t('files.collaboration.shareFile')}
              </FileLink>
            </>
          }
        />
        <form
          role="search"
          aria-label={t('files.collaboration.searchShares')}
          onSubmit={(event) => {
            event.preventDefault();
            if (searchValidation.validate()) filter({ search: searchTerm });
          }}
        >
          <Toolbar
            label={t('files.collaboration.searchShares')}
            primary={
              <div className="min-w-48 flex-1">
                <SearchBox
                  presentation="bar"
                  label={t('files.collaboration.search')}
                  placeholder={t('files.collaboration.search')}
                  submitLabel={t('files.collaboration.searchAction')}
                  value={search}
                  {...searchValidation.inputProps}
                  onValueChange={(value) => {
                    if (!value && query.search) filter({ search: '' });
                    setSearch(value);
                  }}
                />
                {searchValidation.invalid ? (
                  <p
                    id={searchValidation.messageId}
                    role="alert"
                    className="mt-1 text-xs text-danger"
                  >
                    {t('files.discovery.searchTooLong', { limit: fileSearchQueryLimits.shares })}
                  </p>
                ) : null}
              </div>
            }
            secondary={
              <>
                <SelectField
                  presentation="toolbar"
                  label={t('files.collaboration.stateFilter')}
                  value={query.state}
                  onValueChange={(state) => filter({ state: state as ShareQuery['state'] })}
                  options={(['', 'active', 'paused', 'expired', 'revoked'] as const).map(
                    (value) => ({
                      value,
                      label: t(`files.collaboration.filters.${value || 'all'}`),
                    }),
                  )}
                />
                <SelectField
                  presentation="toolbar"
                  label={t('files.collaboration.sort')}
                  value={query.sort}
                  onValueChange={(sort) => filter({ sort: sort as ShareQuery['sort'] })}
                  options={(['newest', 'oldest', 'name'] as const).map((value) => ({
                    value,
                    label: t(`files.collaboration.sorts.${value}`),
                  }))}
                />
              </>
            }
          />
        </form>
        {listing?.metadataLimited ? (
          <p role="status" className="text-sm text-ink-muted">
            {t('files.collaboration.metadataLimited')}
          </p>
        ) : null}
        {failure ? (
          <StateSurface
            state="error"
            announcement="urgent"
            icon={<Cloud />}
            title={failure}
            description={t('files.collaboration.refreshHint')}
            actionLabel={t('files.refresh')}
            onAction={refresh}
          />
        ) : loading ? (
          <StateSurface
            state="loading"
            icon={<Share2 />}
            title={t('files.collaboration.loadingShares')}
            description={t('files.collaboration.managementHint')}
          />
        ) : !listing?.items.length ? (
          <StateSurface
            state="empty"
            icon={<Share2 />}
            title={t(
              outOfRange
                ? 'files.collaboration.emptyPage'
                : hasFilters
                  ? 'files.collaboration.noMatches'
                  : 'files.noShares',
            )}
            description={t(
              outOfRange
                ? 'files.collaboration.emptyPageHint'
                : hasFilters
                  ? 'files.collaboration.noMatchesHint'
                  : 'files.noSharesHint',
            )}
            actionLabel={t(
              outOfRange
                ? 'files.collaboration.firstPage'
                : hasFilters
                  ? 'files.clearFileFilters'
                  : 'files.collaboration.shareFile',
            )}
            onAction={() => {
              if (outOfRange) filter({ page: 1 });
              else if (hasFilters) filter({ search: '', state: '' });
              else port.navigate('files');
            }}
          />
        ) : (
          <section aria-label={t('files.collaboration.links')}>
            <p role="status" className="mb-1 text-sm text-ink-muted">
              {t('files.collaboration.resultCount', { count: listing.total })}
            </p>
            <ul className="divide-y divide-border">
              {listing.items.map((share) => (
                <ShareListItem
                  key={share.id}
                  share={share}
                  opening={
                    opening?.scope === shareScope && opening.shareId === share.id
                      ? opening.action
                      : undefined
                  }
                  copying={copying}
                  feedback={
                    feedback?.scope === shareScope && feedback.shareId === share.id
                      ? feedback
                      : undefined
                  }
                  shareHref={port.shareLink(share.token)}
                  onAction={act}
                />
              ))}
            </ul>
          </section>
        )}
        {listing && listing.total > listing.pageSize ? (
          <nav
            aria-label={t('files.collaboration.pagination')}
            className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4"
          >
            <Action
              variant="quiet"
              disabled={query.page <= 1}
              onPress={() => filter({ page: query.page - 1 })}
            >
              {t('files.collaboration.previous')}
            </Action>
            <p className="text-sm text-ink-muted">
              {t('files.collaboration.pageCount', { page: listing.page, total: listing.total })}
            </p>
            <Action
              variant="quiet"
              disabled={query.page * listing.pageSize >= listing.total}
              onPress={() => filter({ page: query.page + 1 })}
            >
              {t('files.collaboration.next')}
            </Action>
          </nav>
        ) : null}
        {dialog?.action === 'settings' ? (
          <ShareSettingsDialog
            share={dialog.share}
            onClose={closeDialog}
            onSaved={() => {
              setOpened(undefined);
              refresh();
            }}
          />
        ) : null}
        {dialog?.action === 'details' ? (
          <ShareDetailDrawer share={dialog.share} onClose={closeDialog} />
        ) : null}
        {confirmation ? (
          <ShareStateConfirmation
            key={confirmation.share.id}
            command={confirmation}
            onClose={(refreshNeeded) => {
              setConfirmation(undefined);
              if (refreshNeeded) refresh();
            }}
            onSettled={() => {
              setConfirmation(undefined);
              refresh();
            }}
          />
        ) : null}
      </Page>
    </>
  );
}
