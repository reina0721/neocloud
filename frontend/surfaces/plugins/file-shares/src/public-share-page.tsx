'use client';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { CurrentSiteLogo, useSiteProfile } from '@neocloud/surface/administration/runtime';
import {
  Page,
  PageHeader,
  ProductMasthead,
  Section,
  Toolbar,
} from '@neocloud/surface-foundation/layout';
import { Action } from '@neocloud/ui-adapter/action';
import { CheckboxField, PasswordField, SelectField } from '@neocloud/ui-adapter/form-field';
import { IconAction } from '@neocloud/ui-adapter/icon-action';
import {
  MenuButton,
  type MenuContextAnchor,
  type MenuGroup,
} from '@neocloud/ui-adapter/menu-button';
import { SearchBox } from '@neocloud/ui-adapter/search-box';
import { StateSurface } from '@neocloud/ui-adapter/state-surface';
import { Cloud, FileGlyph, MoreHorizontal, Search } from '../../../src/files/icons';
import { usePublicFiles } from '../../../src/files/runtime';
import { formatFileBytes } from '../../../src/files/format';
import { fileSearchQueryLimits } from '../../../src/files/search-query-limits.generated';
import { textWriteLimit } from '../../../src/files/text-limits';
import { useFileSearchValidation } from '../../../src/files/use-file-search-validation';
import {
  FilesError,
  type FilesErrorCode,
  type PublicFileEntry,
  type PublicShare,
  type PublicFileListing,
  type PublicFileQuery,
  type SharedBatchResult,
} from '../../../src/files/model';
import { initialPublicQuery, publicMediaEntry, publicTextEntry } from './public-entry';
import type { PublicChange } from './change-dialog';

// 目录首屏不加载尚未打开的编辑、目标选择或上传对话框。
const PublicCreateDialog = lazy(() =>
  import('./content-dialogs').then((module) => ({ default: module.PublicCreateDialog })),
);
const PublicPreviewDialog = lazy(() =>
  import('./content-dialogs').then((module) => ({ default: module.PublicPreviewDialog })),
);
const PublicChangeDialog = lazy(() =>
  import('./change-dialog').then((module) => ({ default: module.PublicChangeDialog })),
);
const PublicUploadDialog = lazy(() =>
  import('./upload-dialog').then((module) => ({ default: module.PublicUploadDialog })),
);

function canBrowseRoot(share: PublicShare) {
  return (
    !share.locked && !share.denied && share.root?.kind === 'folder' && share.permissions?.browse
  );
}

function errorCode(error: unknown): FilesErrorCode {
  return error instanceof FilesError ? error.code : 'unavailable';
}

const entryMenuActions = ['rename', 'move', 'copy', 'trash'] as const;
const entryFocusControl = 'button:not(:disabled), input[type="checkbox"]:not(:disabled)';
const searchLimit = fileSearchQueryLimits.publicEntries;

function isEntryControl(row: HTMLElement, target: EventTarget | null): target is HTMLElement {
  return target instanceof HTMLElement && row.contains(target) && target.matches(entryFocusControl);
}

export function PublicSharePage() {
  const port = usePublicFiles(),
    { t } = useFrontendTranslation();
  const { profile } = useSiteProfile();
  const siteName = profile?.name || 'NeoCloud';
  const [share, setShare] = useState<PublicShare>(),
    [listing, setListing] = useState<PublicFileListing>(),
    [query, setQuery] = useState<PublicFileQuery>(initialPublicQuery),
    [search, setSearch] = useState(''),
    [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true),
    [failure, setFailure] = useState<FilesErrorCode>(),
    [directoryUnavailable, setDirectoryUnavailable] = useState(false),
    [notice, setNotice] = useState(''),
    [password, setPassword] = useState(''),
    [unlocking, setUnlocking] = useState(false),
    [unlockNeedsRecheck, setUnlockNeedsRecheck] = useState(false),
    [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<readonly PublicFileEntry[]>([]),
    [batchFailures, setBatchFailures] = useState<readonly { id: string; message: string }[]>([]);
  const [creating, setCreating] = useState<'folder' | 'text' | 'markdown'>(),
    [preview, setPreview] = useState<Readonly<{ entry: PublicFileEntry; edit: boolean }>>(),
    [change, setChange] = useState<PublicChange>(),
    [uploading, setUploading] = useState(false);
  const [entryMenu, setEntryMenu] =
    useState<Readonly<{ entry: PublicFileEntry; anchor?: MenuContextAnchor | undefined }>>();
  const reading = useRef<AbortController>(null);
  const unlockRequest = useRef<AbortController>(null);
  const focusAfterNavigation = useRef<PublicFileQuery>(null);
  const currentBreadcrumb = useRef<HTMLSpanElement>(null);
  const searchValidation = useFileSearchValidation(query.parent, search, searchLimit);
  const uploadSaved = useRef(false);
  const closeActions = useCallback(() => {
    setCreating(undefined);
    setPreview(undefined);
    setChange(undefined);
    setUploading(false);
    setEntryMenu(undefined);
    uploadSaved.current = false;
  }, []);
  const clearDirectory = useCallback(() => {
    setShare(undefined);
    setListing(undefined);
    setSelected([]);
    setBatchFailures([]);
    setNotice('');
    closeActions();
  }, [closeActions]);
  const cancelUnlock = useCallback(() => {
    const request = unlockRequest.current;
    unlockRequest.current = null;
    request?.abort();
  }, []);
  useEffect(() => cancelUnlock, [port, cancelUnlock]);
  useEffect(() => {
    const controller = new AbortController();
    reading.current = controller;
    void (async () => {
      try {
        const value = await port.metadata(controller.signal);
        if (controller.signal.aborted) return;
        if (!canBrowseRoot(value)) {
          if (value.locked || value.denied || (query.parent && query.parent !== value.root?.id))
            clearDirectory();
          setShare(value);
          return;
        }
        try {
          const entries = await port.entries(query, controller.signal);
          if (controller.signal.aborted) return;
          setShare(value);
          setListing(entries);
          setSelected((current) =>
            entries.items.filter((entry) => current.some((item) => item.id === entry.id)),
          );
          setBatchFailures((current) =>
            current.filter((item) => entries.items.some((entry) => entry.id === item.id)),
          );
        } catch (error) {
          if (controller.signal.aborted) return;
          const code = errorCode(error);
          if (
            !query.parent ||
            query.parent === value.root?.id ||
            (code !== 'forbidden' && code !== 'missing')
          )
            throw error;
          clearDirectory();
          // 目录请求失败时链接本身也可能已撤销，重新验证后再提供返回入口。
          const root = await port.metadata(controller.signal);
          if (controller.signal.aborted) return;
          if (!canBrowseRoot(root)) setShare(root);
          else if (query.parent !== root.root?.id) setDirectoryUnavailable(true);
          else throw error;
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          clearDirectory();
          setFailure(errorCode(error));
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => {
      controller.abort();
      if (reading.current === controller) reading.current = null;
    };
  }, [port, query, revision, clearDirectory]);
  useEffect(() => {
    if (loading || focusAfterNavigation.current !== query) return;
    focusAfterNavigation.current = null;
    if (listing) currentBreadcrumb.current?.focus();
  }, [listing, loading, query]);
  const beginRead = () => {
    focusAfterNavigation.current = null;
    reading.current?.abort();
    cancelUnlock();
    setUnlocking(false);
    setUnlockNeedsRecheck(false);
    setLoading(true);
    setFailure(undefined);
    setDirectoryUnavailable(false);
    setListing(undefined);
    closeActions();
  };
  const refresh = () => {
    beginRead();
    setRevision((value) => value + 1);
  };
  async function unlock() {
    if (loading || unlockNeedsRecheck || unlockRequest.current) return;
    const request = new AbortController();
    unlockRequest.current = request;
    setUnlocking(true);
    setFailure(undefined);
    try {
      await port.unlock(password, request.signal);
      if (unlockRequest.current !== request) return;
      setPassword('');
      setSelected([]);
      searchValidation.reset();
      setSearch('');
      setQuery(initialPublicQuery);
      refresh();
    } catch (error) {
      if (unlockRequest.current !== request) return;
      const code = errorCode(error);
      if (['invalid', 'missing', 'forbidden', 'unauthenticated'].includes(code)) {
        setPassword('');
        clearDirectory();
      }
      if (code === 'invalid') setUnlockNeedsRecheck(true);
      else setFailure(code);
    } finally {
      if (unlockRequest.current === request) {
        unlockRequest.current = null;
        setUnlocking(false);
      }
    }
  }
  const navigate = (next: PublicFileQuery, focusDirectory = false) => {
    beginRead();
    setSelected([]);
    setBatchFailures([]);
    if (focusDirectory) focusAfterNavigation.current = next;
    setQuery(next);
  };
  const openFolder = (parent: string) => {
    searchValidation.reset();
    setSearch('');
    navigate({ ...query, parent, search: '', page: 1 }, true);
  };
  const updateSearch = (value: string) => {
    setSearch(value);
    if (!value) {
      searchValidation.reset();
      if (query.search) navigate({ ...query, search: '', page: 1 });
    }
  };
  const root = share?.root,
    rights = listing?.permissions ?? share?.permissions,
    limits = share?.limits;
  const items = loading
    ? []
    : root?.kind === 'folder'
      ? (listing?.items ?? [])
      : root
        ? [root]
        : [];
  const parent = listing?.breadcrumbs.at(-1)?.id ?? root?.id ?? '';
  const currentSelected = items.filter((entry) => selected.some((item) => item.id === entry.id));
  const canDownloadSelection =
    currentSelected.length > 0 && currentSelected.every((entry) => entry.permissions.download);
  const archiveLimit = limits?.archiveBatchEntries ?? limits?.batchEntries ?? 0;
  const archiveSelectionTooLarge = currentSelected.length > archiveLimit;
  const pageSelection = items.slice(0, limits?.batchEntries ?? 0);
  const toggle = (entry: PublicFileEntry, checked: boolean) =>
    setSelected((value) =>
      checked
        ? value.some((item) => item.id === entry.id) || value.length >= (limits?.batchEntries ?? 20)
          ? value
          : [...value, entry]
        : value.filter((item) => item.id !== entry.id),
    );
  const run = (operation: () => Promise<void>) => {
    if (busy) return;
    setEntryMenu(undefined);
    setBusy(true);
    setFailure(undefined);
    void operation()
      .catch((error: unknown) => setFailure(errorCode(error)))
      .finally(() => setBusy(false));
  };
  const applied = (result: SharedBatchResult) => {
    const failed = result.items.filter((item) => item.errorCode);
    setSelected((value) => value.filter((entry) => failed.some((item) => item.id === entry.id)));
    setBatchFailures(
      failed.map((item) => ({ id: item.id, message: t(`publicFiles.errors.${item.errorCode}`) })),
    );
    setNotice(t(`publicFiles.collaboration.${failed.length ? 'batchPartial' : 'batchSucceeded'}`));
    setChange(undefined);
    refresh();
  };
  const saved = () => {
    setCreating(undefined);
    setPreview(undefined);
    setNotice(t('publicFiles.collaboration.batchSucceeded'));
    refresh();
  };
  return (
    <main
      id="main-content"
      className="surface-public-share min-h-screen wrap-anywhere bg-canvas p-4 text-ink sm:p-6"
    >
      <Page>
        <ProductMasthead name={siteName} description={t('publicFiles.title')} />
        <Toolbar
          label={t('publicFiles.title')}
          primary={
            <a
              href="/home"
              aria-label={siteName}
              className="flex min-w-0 items-center gap-3 text-xl font-bold"
            >
              <CurrentSiteLogo
                className="size-7 shrink-0"
                fallback={<Cloud className="size-7 text-brand" />}
              />
              <span className="hidden truncate sm:inline">{siteName}</span>
            </a>
          }
          secondary={
            <>
              {!loading && share && (!query.parent || (!share.locked && !share.denied)) ? (
                <a
                  className="rounded-control border border-border px-4 py-2 text-sm"
                  href={port.saveShortcutHref()}
                >
                  {t('publicFiles.saveShortcut')}
                </a>
              ) : null}
              {!directoryUnavailable ? (
                <Action variant="secondary" onPress={refresh}>
                  {t('publicFiles.refresh')}
                </Action>
              ) : null}
            </>
          }
        />
        {profile?.description ? (
          <p className="whitespace-pre-wrap break-words text-sm text-ink-muted">
            {profile.description}
          </p>
        ) : null}
        <PageHeader
          title={
            (!share?.locked && !share?.denied && (share?.title || root?.name)) ||
            t('publicFiles.title')
          }
          description={t(
            root?.kind === 'file'
              ? 'publicFiles.collaboration.rootProtected'
              : 'publicFiles.collaboration.subtitle',
          )}
        />
        {failure ? (
          <p role="alert" className="text-danger">
            {t(`publicFiles.errors.${failure}`)}
          </p>
        ) : null}
        {failure === 'unauthenticated' ? (
          <a href={port.signInHref()} className="text-sm text-brand underline">
            {t('publicFiles.access.signIn')}
          </a>
        ) : null}
        {notice ? <p role="status">{notice}</p> : null}
        {loading && share ? <p role="status">{t('publicFiles.loading')}</p> : null}
        {loading && !share ? (
          <StateSurface
            state="loading"
            icon={<Cloud />}
            title={t('publicFiles.loading')}
            description={t('publicFiles.collaboration.subtitle')}
          />
        ) : directoryUnavailable ? (
          <StateSurface
            state="permission-denied"
            icon={<Cloud />}
            title={t('publicFiles.childUnavailable')}
            description={t('publicFiles.childUnavailableDescription')}
            announcement="urgent"
            actionLabel={t('publicFiles.returnToRoot')}
            onAction={() => openFolder('')}
          />
        ) : share?.denied ? (
          <section className="space-y-4">
            <StateSurface
              state="error"
              icon={<Cloud />}
              title={t('publicFiles.access.denied')}
              description={t(
                share.signInRequired
                  ? 'publicFiles.access.signInHint'
                  : 'publicFiles.access.deniedHint',
              )}
            />
            {share.signInRequired ? (
              <a
                href={port.signInHref()}
                className="inline-block rounded-control border border-border px-4 py-2 text-sm"
              >
                {t('publicFiles.access.signIn')}
              </a>
            ) : port.switchAccount ? (
              <Action variant="secondary" onPress={port.switchAccount}>
                {t('publicFiles.access.switchAccount')}
              </Action>
            ) : null}
          </section>
        ) : unlockNeedsRecheck ? (
          <StateSurface
            state="error"
            icon={<Cloud />}
            title={t('publicFiles.unlockPolicyChanged')}
            description={t('publicFiles.unlockPolicyChangedHint')}
            announcement="urgent"
            actionLabel={t('publicFiles.recheckAccess')}
            onAction={refresh}
          />
        ) : share?.locked || (!share && failure === 'locked') ? (
          <Section title={t('publicFiles.password')} contentInset>
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void unlock();
              }}
            >
              <PasswordField
                label={t('publicFiles.password')}
                value={password}
                disabled={loading || unlocking}
                purpose="current"
                showLabel={t('publicFiles.showPassword')}
                hideLabel={t('publicFiles.hidePassword')}
                onChange={(event) => setPassword(event.target.value)}
              />
              <Action type="submit" disabled={loading} loading={unlocking}>
                {t('publicFiles.unlock')}
              </Action>
            </form>
          </Section>
        ) : root && rights && limits ? (
          <>
            {!loading && root.kind === 'folder' && (rights.create || rights.upload) ? (
              <Toolbar
                label={t('publicFiles.title')}
                primary={
                  <div className="flex flex-wrap gap-2">
                    {root.kind === 'folder' && rights.create ? (
                      <>
                        <Action variant="secondary" onPress={() => setCreating('folder')}>
                          {t('publicFiles.collaboration.newFolder')}
                        </Action>
                        <Action variant="secondary" onPress={() => setCreating('text')}>
                          {t('publicFiles.collaboration.newText')}
                        </Action>
                        <Action variant="secondary" onPress={() => setCreating('markdown')}>
                          {t('publicFiles.collaboration.newMarkdown')}
                        </Action>
                      </>
                    ) : null}
                    {root.kind === 'folder' && rights.upload ? (
                      <Action onPress={() => setUploading(true)}>
                        {t('publicFiles.collaboration.upload')}
                      </Action>
                    ) : null}
                  </div>
                }
              />
            ) : null}
            {root.kind === 'folder' && rights.browse ? (
              <Section title={t('publicFiles.collaboration.search')} contentInset>
                <form
                  className="flex flex-wrap items-end gap-3"
                  role="search"
                  aria-label={t('publicFiles.collaboration.search')}
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!searchValidation.validate()) return;
                    navigate({ ...query, search, page: 1 });
                  }}
                >
                  <div className="w-full min-w-0 sm:w-64">
                    <SearchBox
                      presentation="bar"
                      label={t('publicFiles.collaboration.search')}
                      placeholder={t('publicFiles.collaboration.search')}
                      submitLabel={t('publicFiles.collaboration.searchAction')}
                      value={search}
                      {...searchValidation.inputProps}
                      onValueChange={updateSearch}
                    />
                  </div>
                  <SelectField
                    label={t('publicFiles.collaboration.sort')}
                    value={query.sort}
                    onValueChange={(value) =>
                      navigate({ ...query, sort: value as PublicFileQuery['sort'], page: 1 })
                    }
                    options={(['name', 'size', 'updated', 'created'] as const).map((value) => ({
                      value,
                      label: t(`publicFiles.collaboration.sorts.${value}`),
                    }))}
                  />
                  <SelectField
                    label={t('publicFiles.collaboration.direction')}
                    value={query.desc ? 'desc' : 'asc'}
                    onValueChange={(value) =>
                      navigate({ ...query, desc: value === 'desc', page: 1 })
                    }
                    options={[
                      { value: 'asc', label: t('publicFiles.collaboration.ascending') },
                      { value: 'desc', label: t('publicFiles.collaboration.descending') },
                    ]}
                  />
                  <SelectField
                    label={t('publicFiles.collaboration.scope')}
                    value={query.scope}
                    onValueChange={(value) =>
                      navigate({ ...query, scope: value as PublicFileQuery['scope'], page: 1 })
                    }
                    options={[
                      { value: 'folder', label: t('publicFiles.collaboration.currentFolder') },
                      { value: 'tree', label: t('publicFiles.collaboration.subtree') },
                    ]}
                  />
                </form>
                {searchValidation.invalid ? (
                  <p
                    id={searchValidation.messageId}
                    role="alert"
                    className="mt-2 text-sm text-danger"
                  >
                    {t('publicFiles.searchTooLong', { limit: searchLimit })}
                  </p>
                ) : null}
              </Section>
            ) : null}
            {listing ? (
              <nav aria-label={t('publicFiles.path')} className="flex flex-wrap gap-2">
                {listing.breadcrumbs.map((entry) =>
                  entry.id === parent ? (
                    <span
                      key={entry.id}
                      ref={currentBreadcrumb}
                      aria-current="location"
                      tabIndex={-1}
                      className="min-w-0 max-w-full self-center rounded-control px-4 py-2 text-sm font-semibold text-ink [overflow-wrap:anywhere]"
                    >
                      {entry.name}
                    </span>
                  ) : (
                    <div key={entry.id} className="min-w-0 max-w-full">
                      <Action variant="quiet" fullWidth onPress={() => openFolder(entry.id)}>
                        <span className="min-w-0 max-w-40 truncate" title={entry.name}>
                          {entry.name}
                        </span>
                      </Action>
                    </div>
                  ),
                )}
              </nav>
            ) : null}
            {root.kind === 'folder' && !rights.browse ? (
              <StateSurface
                state="empty"
                icon={<Cloud />}
                title={t('publicFiles.collaboration.uploadOnly')}
                description={t('publicFiles.collaboration.uploadLocation')}
              />
            ) : (
              <>
                {!loading && selected.length ? (
                  <Toolbar
                    label={t('publicFiles.collaboration.selected', { count: selected.length })}
                    primary={
                      <div className="flex flex-wrap gap-2">
                        <span>
                          {t('publicFiles.collaboration.selected', { count: selected.length })}
                        </span>
                        {canDownloadSelection ? (
                          <Action
                            variant="secondary"
                            disabled={busy || archiveSelectionTooLarge}
                            onPress={() => run(() => port.archive(currentSelected))}
                          >
                            {t('publicFiles.collaboration.archive')}
                          </Action>
                        ) : null}
                        {(['move', 'copy', 'trash'] as const).map((action) =>
                          currentSelected.length > 0 &&
                          currentSelected.every(
                            (entry) => entry.permissions[action === 'trash' ? 'delete' : action],
                          ) &&
                          root.kind === 'folder' ? (
                            <Action
                              key={action}
                              variant="secondary"
                              disabled={busy}
                              onPress={() =>
                                setChange({ action, entries: currentSelected, batch: true })
                              }
                            >
                              {t(
                                `publicFiles.collaboration.${action === 'trash' ? 'batchTrash' : action === 'move' ? 'batchMove' : 'batchCopy'}`,
                              )}
                            </Action>
                          ) : null,
                        )}
                        {canDownloadSelection && archiveSelectionTooLarge ? (
                          <p role="status" className="basis-full text-xs text-ink-muted">
                            {t('publicFiles.collaboration.archiveLimit', { count: archiveLimit })}
                          </p>
                        ) : null}
                      </div>
                    }
                  />
                ) : null}
                {!loading && batchFailures.length ? (
                  <ul className="space-y-2 text-sm text-danger" aria-live="polite">
                    {batchFailures.map((item) => (
                      <li key={item.id}>
                        {selected.find((entry) => entry.id === item.id)?.name}: {item.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <Section title={root.name} contentInset>
                  {root.kind === 'folder' && pageSelection.length ? (
                    <CheckboxField
                      label={
                        pageSelection.length < items.length
                          ? t('publicFiles.collaboration.selectPageFirst', {
                              count: pageSelection.length,
                            })
                          : t('publicFiles.collaboration.selectPage')
                      }
                      checked={pageSelection.every(({ id }) =>
                        currentSelected.some((entry) => entry.id === id),
                      )}
                      onCheckedChange={(checked) => setSelected(checked ? pageSelection : [])}
                    />
                  ) : null}
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map((entry) => {
                      const entryRights = entry.permissions;
                      const protectedRoot = entry.id === root.id;
                      const actions = protectedRoot
                        ? []
                        : entryMenuActions.filter(
                            (action) => entryRights[action === 'trash' ? 'delete' : action],
                          );
                      const organize = actions.filter((action) => action !== 'trash');
                      const groups: MenuGroup[] = [];
                      if (organize.length)
                        groups.push({
                          id: 'organize',
                          label: t('publicFiles.entryMenu.organize'),
                          items: organize.map((id) => ({
                            id,
                            label: t(`publicFiles.collaboration.${id}`),
                          })),
                        });
                      if (actions.includes('trash'))
                        groups.push({
                          id: 'trash',
                          label: t('publicFiles.entryMenu.trash'),
                          items: [
                            {
                              id: 'trash',
                              label: t('publicFiles.collaboration.trash'),
                              tone: 'danger',
                            },
                          ],
                        });
                      const menu = entryMenu?.entry === entry ? entryMenu : undefined;
                      const menuLabel = t('publicFiles.entryMenu.actionsFor', { name: entry.name });
                      const openMenu = (anchor?: MenuContextAnchor) => {
                        if (!busy && groups.length) setEntryMenu({ entry, anchor });
                      };
                      return (
                        <article
                          key={entry.id}
                          data-shared-entry-id={entry.id}
                          className="min-w-0 space-y-3 rounded-panel border border-border bg-surface p-4"
                          onContextMenu={(event) => {
                            const target = event.target;
                            const row = event.currentTarget;
                            if (
                              busy ||
                              !groups.length ||
                              event.defaultPrevented ||
                              !(target instanceof Element) ||
                              !row.contains(target)
                            )
                              return;
                            const active = row.ownerDocument.activeElement;
                            const element = isEntryControl(row, active)
                              ? active
                              : row.querySelector<HTMLButtonElement>(
                                  '[data-share-entry-menu] > button:not(:disabled)',
                                );
                            if (!element) return;
                            event.preventDefault();
                            event.stopPropagation();
                            element.focus({ preventScroll: true });
                            openMenu(
                              event.button === 2 || event.ctrlKey
                                ? { element, point: { x: event.clientX, y: event.clientY } }
                                : { element },
                            );
                          }}
                          onKeyDownCapture={(event) => {
                            const element = event.target;
                            const row = event.currentTarget;
                            if (
                              busy ||
                              !groups.length ||
                              event.defaultPrevented ||
                              event.nativeEvent.isComposing ||
                              event.altKey ||
                              event.ctrlKey ||
                              event.metaKey ||
                              (event.key !== 'ContextMenu' &&
                                !(event.shiftKey && event.key === 'F10')) ||
                              row.ownerDocument.activeElement !== element ||
                              !isEntryControl(row, element)
                            )
                              return;
                            event.preventDefault();
                            event.stopPropagation();
                            openMenu({ element });
                          }}
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <FileGlyph kind={entry.kind} mediaType={entry.mediaType} />
                            <span className="min-w-0 flex-1 break-words font-medium">
                              {entry.name}
                            </span>
                            {groups.length ? (
                              <div
                                className="shrink-0"
                                data-share-entry-menu
                                onClickCapture={(event) => {
                                  if (!(event.target instanceof Element)) return;
                                  const button = event.target.closest('button:not(:disabled)');
                                  if (
                                    button instanceof HTMLButtonElement &&
                                    button.parentElement === event.currentTarget
                                  )
                                    button.focus({ preventScroll: true });
                                }}
                              >
                                {busy ? (
                                  <IconAction label={menuLabel} size="sm" disabled>
                                    <MoreHorizontal className="size-5" aria-hidden="true" />
                                  </IconAction>
                                ) : (
                                  <MenuButton
                                    label={<MoreHorizontal className="size-5" aria-hidden="true" />}
                                    ariaLabel={menuLabel}
                                    triggerVariant="icon"
                                    triggerSize="sm"
                                    groups={groups}
                                    isOpen={Boolean(menu)}
                                    contextAnchor={menu?.anchor}
                                    onOpenChange={(open) => {
                                      if (open) openMenu();
                                      else
                                        setEntryMenu((current) =>
                                          current?.entry === entry ? undefined : current,
                                        );
                                    }}
                                    onAction={(id) => {
                                      const action = actions.find((value) => value === id);
                                      if (menu && !busy && action)
                                        setChange({ action, entries: [entry], batch: false });
                                    }}
                                  />
                                )}
                              </div>
                            ) : null}
                          </div>
                          <p className="text-sm text-ink-muted">
                            {entry.kind === 'file' ? formatFileBytes(entry.sizeBytes) : ''}
                          </p>
                          {!protectedRoot ? (
                            <CheckboxField
                              label={t('publicFiles.collaboration.select', { name: entry.name })}
                              checked={selected.some((item) => item.id === entry.id)}
                              disabled={
                                !selected.some((item) => item.id === entry.id) &&
                                selected.length >= limits.batchEntries
                              }
                              onCheckedChange={(checked) => toggle(entry, checked)}
                            />
                          ) : null}
                          <div className="flex flex-wrap gap-2">
                            {entry.kind === 'folder' && entryRights.browse ? (
                              <Action variant="secondary" onPress={() => openFolder(entry.id)}>
                                {t('publicFiles.open')}
                              </Action>
                            ) : null}
                            {entryRights.preview &&
                            (publicTextEntry(entry) || publicMediaEntry(entry)) ? (
                              <Action
                                variant="secondary"
                                onPress={() => setPreview({ entry, edit: false })}
                              >
                                {t('publicFiles.collaboration.preview')}
                              </Action>
                            ) : null}
                            {entryRights.modify && publicTextEntry(entry) ? (
                              <Action
                                variant="secondary"
                                onPress={() => setPreview({ entry, edit: true })}
                              >
                                {t('publicFiles.collaboration.edit')}
                              </Action>
                            ) : null}
                            {entryRights.download && entry.kind === 'file' ? (
                              <Action
                                variant="secondary"
                                disabled={busy}
                                onPress={() => run(() => port.download(entry))}
                              >
                                {t('publicFiles.download')}
                              </Action>
                            ) : null}
                            {entry.kind === 'shortcut' ? (
                              <p className="text-sm text-ink-muted">
                                {t('publicFiles.shortcutUnavailable')}
                              </p>
                            ) : null}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                  {listing?.items.length === 0 && !loading ? (
                    <StateSurface
                      state="empty"
                      icon={query.search ? <Search /> : <Cloud />}
                      title={t(query.search ? 'publicFiles.noMatches' : 'publicFiles.empty')}
                      description={t(
                        query.search ? 'publicFiles.noMatchesDescription' : 'publicFiles.emptyDescription',
                      )}
                      {...(query.search
                        ? {
                            actionLabel: t('publicFiles.clearSearch'),
                            onAction: () => {
                              updateSearch('');
                              searchValidation.inputRef.current?.focus();
                            },
                          }
                        : {})}
                    />
                  ) : null}
                </Section>
                {listing ? (
                  <Toolbar
                    label={t('publicFiles.collaboration.pageCount', {
                      page: listing.page,
                      total: listing.total,
                    })}
                    primary={
                      <p>
                        {t('publicFiles.collaboration.pageCount', {
                          page: listing.page,
                          total: listing.total,
                        })}
                      </p>
                    }
                    secondary={
                      <>
                        <Action
                          variant="secondary"
                          disabled={query.page === 1}
                          onPress={() => navigate({ ...query, page: query.page - 1 })}
                        >
                          {t('publicFiles.collaboration.previous')}
                        </Action>
                        <Action
                          variant="secondary"
                          disabled={listing.page * listing.pageSize >= listing.total}
                          onPress={() => navigate({ ...query, page: query.page + 1 })}
                        >
                          {t('publicFiles.collaboration.next')}
                        </Action>
                      </>
                    }
                  />
                ) : null}
              </>
            )}
            <Suspense fallback={<p role="status">{t('publicFiles.loading')}</p>}>
              {creating ? (
                <PublicCreateDialog
                  kind={creating}
                  parent={parent}
                  maxWriteBytes={textWriteLimit(limits)}
                  onClose={() => setCreating(undefined)}
                  onSaved={saved}
                />
              ) : null}
              {preview ? (
                <PublicPreviewDialog
                  key={preview.entry.id}
                  entry={preview.entry}
                  edit={preview.edit}
                  maxPreviewBytes={limits.maxPreviewBytes}
                  maxWriteBytes={textWriteLimit(limits)}
                  onClose={() => setPreview(undefined)}
                  onSaved={saved}
                />
              ) : null}
              {change ? (
                <PublicChangeDialog
                  change={change}
                  root={root}
                  parent={parent}
                  onClose={() => setChange(undefined)}
                  onApplied={applied}
                />
              ) : null}
              {uploading ? (
                <PublicUploadDialog
                  parent={parent}
                  limit={limits.batchEntries}
                  onRecheckAccess={refresh}
                  onClose={() => {
                    setUploading(false);
                    if (uploadSaved.current) refresh();
                  }}
                  onSaved={() => {
                    uploadSaved.current = true;
                  }}
                />
              ) : null}
            </Suspense>
          </>
        ) : null}
      </Page>
    </main>
  );
}
