'use client';
import { useRef, useState } from 'react';
import { useFrontendTranslation, formatDate, formatTimeOfDay, formatNumber } from '@neocloud/i18n';
import { Page, PageHeader, Section } from '@neocloud/surface-foundation/layout';
import {
  Collection,
  CollectionPagination,
  CollectionQuery,
} from '@neocloud/surface-foundation/collection';
import { Action } from '@neocloud/ui-adapter/action';
import { IconAction } from '@neocloud/ui-adapter/icon-action';
import { PaginationControl } from '@neocloud/ui-adapter/navigation';
import { SelectField, CheckboxField } from '@neocloud/ui-adapter/form-field';
import { SearchBox } from '@neocloud/ui-adapter/search-box';
import { StatusPill } from '@neocloud/ui-adapter/status-pill';
import { NOTIFICATION_CATEGORIES } from '@neocloud/plugin-framework/notifications';
import { route, RouteLink, usePluginNavigation } from '@neocloud/plugin-framework/plugin';
import { usePreferencesPort } from '@neocloud/plugin-framework/preferences';
import type { Preferences } from '@neocloud/surface/preferences-model';
import { CheckCheck, RefreshCw, X } from '../../../src/action-icons';
import { IdentityError, useIdentityPort } from '@neocloud/surface/identity/runtime';
import { useProductInbox } from '../../../src/identity/use-inbox';
import { useIdentityQuery } from '../../../src/identity/use-query';
import { defaultInboxQuery, type InboxQuery } from './query-model';
import { inboxQuerySchema } from './query';
import {
  IdentityModeNotice,
  IdentityMutationError,
  IdentityQueryState,
  IdentityEmptyState,
} from '../../../src/identity/query-state';
export function InboxPage({
  id,
  query,
  queryKey,
}: Readonly<{ id?: string; query?: InboxQuery | null; queryKey?: string }>) {
  const { t, locale } = useFrontendTranslation();
  const port = useIdentityPort();
  const region = usePreferencesPort<Preferences>().getSnapshot().localeRegion;
  const timestamp = (value: number) =>
    formatDate(locale, value, region.timeZone === 'auto' ? {} : { timeZone: region.timeZone }) +
    ' · ' +
    formatTimeOfDay(locale, region, value);
  const filters = query ?? defaultInboxQuery;
  const inbox = useProductInbox({ query: { ...filters, pageSize: 20 }, ...(id ? { id } : {}) });
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const [localPage, setLocalPage] = useState(1);
  const [appliedQueryKey, setAppliedQueryKey] = useState(queryKey);
  const [showListMutationError, setShowListMutationError] = useState(false);
  const navigation = usePluginNavigation();
  const listLocation = {
    q: filters.q,
    category: filters.category,
    read: filters.read,
    page: String(filters.page),
  };
  const [filterError, setFilterError] = useState<IdentityError | null>(null);
  const [search, setSearch] = useState(filters.q);
  const searchInput = useRef<HTMLInputElement>(null);
  if (appliedQueryKey !== queryKey) {
    setAppliedQueryKey(queryKey);
    setSearch(filters.q);
    setFilterError(null);
    setSelectedIds([]);
    setLocalPage(1);
    setShowListMutationError(false);
  }
  const selected =
    id === undefined
      ? null
      : (inbox.items.find((item) => item.id === id) ??
        inbox.items.find((item) => item.id === `product:${id}`));
  const localFiltered = inbox.local.filter(
    (item) =>
      (filters.category === 'all' || item.category === filters.category) &&
      (filters.read === 'all' || (filters.read === 'read' ? item.read : !item.read)) &&
      `${item.title} ${item.description ?? ''}`.toLowerCase().includes(filters.q.toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(inbox.total / 20));
  const page = filters.page;
  const items = inbox.remote;
  const selectedItems = items.filter((item) => selectedIds.includes(item.id));
  const listError = inbox.error ?? (query === null ? new IdentityError('validation') : null);
  const listReady = !inbox.loading && !listError;
  const listAccessDenied =
    id === undefined && (listError?.code === 'unauthenticated' || listError?.code === 'forbidden');
  const hasFilters = Boolean(filters.q || filters.category !== 'all' || filters.read !== 'all');
  let association = selected?.target
    ? route(selected.target.routeId, selected.target.params ?? {}, {
        query: selected.target.query ?? {},
        ...(selected.target.fragment ? { fragment: selected.target.fragment } : {}),
      })
    : null;
  if (association) {
    try {
      navigation.href(association);
    } catch {
      association = null;
    }
  }
  const associatedRoute = association?.routeId ?? '';
  const associatedId = association?.query?.id ?? '';
  const linkedRecord = useIdentityQuery(
    `notification.link:${id ?? ''}:${associatedRoute}:${associatedId}`,
    async (service) => {
      if (associatedRoute === 'users.detail') await service.read(associatedId);
      else if (associatedRoute === 'roles.detail') await service.readRole(associatedId);
      else if (associatedRoute === 'account') await service.me();
      else if (associatedRoute === 'system-settings') await service.registrationSettings();
      return true;
    },
  );
  function apply(patch: Partial<InboxQuery>) {
    setFilterError(null);
    try {
      const parsed = inboxQuerySchema.safeParse({ ...filters, ...patch });
      if (!parsed.success) {
        setFilterError(new IdentityError('validation'));
        return;
      }
      const next = parsed.data;
      navigation.navigate(
        route(
          'notifications',
          {},
          {
            query: { q: next.q, category: next.category, read: next.read, page: String(next.page) },
          },
        ),
      );
    } catch (error) {
      setFilterError(error instanceof IdentityError ? error : new IdentityError('unavailable'));
    }
  }
  function resetFilters() {
    searchInput.current?.focus();
    setSearch('');
    setFilterError(null);
    navigation.navigate(route('notifications'));
  }
  function markListRead(ids?: readonly string[]) {
    setShowListMutationError(true);
    return ids ? inbox.markRead(ids) : inbox.markAllRead();
  }
  const unavailable =
    id !== undefined && !selected && !inbox.loading ? new IdentityError('not-found') : null;
  return (
    <Page>
      <PageHeader
        title={
          id === undefined ? t('notifications.nav') : (selected?.title ?? t('management.detail'))
        }
        description={t('notifications.description')}
        actions={
          id === undefined ? (
            listAccessDenied ? null : (
              <Action
                variant="secondary"
                disabled={!listReady || inbox.pending || inbox.unread === 0}
                leadingIcon={<CheckCheck className="size-4" />}
                onPress={() => {
                  void markListRead();
                }}
              >
                {t('management.markAll')}
              </Action>
            )
          ) : (
            <RouteLink target={route('notifications', {}, { query: listLocation })}>
              {t('notifications.back')}
            </RouteLink>
          )
        }
      />
      <IdentityModeNotice mode={port.mode} />
      {!listAccessDenied ? (
        <IdentityMutationError
          error={(id !== undefined || showListMutationError ? inbox.failure : null) ?? filterError}
        />
      ) : null}
      {listAccessDenied ||
      (id !== undefined &&
        (inbox.error || unavailable || query === null || (inbox.loading && !selected))) ? (
        <IdentityQueryState
          error={
            inbox.error ?? unavailable ?? (query === null ? new IdentityError('validation') : null)
          }
          retry={inbox.reload}
        />
      ) : selected ? (
        <Section title={selected.title}>
          <div className="grid gap-4 p-5">
            <p className="text-sm text-ink-muted">{timestamp(selected.createdAt)}</p>
            <p>{selected.description}</p>
            <StatusPill tone={selected.category === 'failure' ? 'danger' : 'neutral'}>
              {t(`shell.notificationCategory.${selected.category}`)}
            </StatusPill>
            <p className="text-sm text-ink-muted">
              {t(selected.read ? 'management.isRead' : 'management.unread')}
            </p>
            {!selected.read ? (
              <Action
                disabled={inbox.pending}
                onPress={() => {
                  void inbox.markRead([selected.id]);
                }}
              >
                {t('management.read')}
              </Action>
            ) : null}
            {association && !linkedRecord.loading && !linkedRecord.error ? (
              <RouteLink target={association}>{t('management.association')}</RouteLink>
            ) : !association || linkedRecord.error ? (
              <p className="text-sm text-ink-muted">{t('management.associationUnavailable')}</p>
            ) : null}
            {association && linkedRecord.loading ? (
              <p role="status" className="text-sm text-ink-muted">
                {t('identityProduct.loading')}
              </p>
            ) : null}
            {association && linkedRecord.error ? (
              <>
                <IdentityMutationError error={linkedRecord.error} />
                <Action variant="secondary" onPress={linkedRecord.reload}>
                  {t('identityProduct.retry')}
                </Action>
              </>
            ) : null}
          </div>
        </Section>
      ) : (
        <Collection
          title={t('notifications.messages')}
          {...(listReady ? { count: t('shell.unreadCount', { count: inbox.unread }) } : {})}
          tools={
            <IconAction
              label={t('identityProduct.refresh')}
              tooltip
              loading={inbox.loading || inbox.pending}
              onPress={inbox.reload}
            >
              <RefreshCw className="size-4" />
            </IconAction>
          }
          query={
            <CollectionQuery
              label={t('notifications.search')}
              search={
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    apply({ q: search, page: 1 });
                  }}
                >
                  <SearchBox
                    label={t('notifications.search')}
                    placeholder={t('notifications.search')}
                    submitLabel={t('notifications.search')}
                    value={search}
                    inputRef={searchInput}
                    onValueChange={(value) => {
                      setSearch(value);
                      if (!value && filters.q) {
                        apply({ q: '', page: 1 });
                      }
                    }}
                  />
                </form>
              }
              filters={
                <>
                  <SelectField
                    presentation="toolbar"
                    label={t('notifications.category')}
                    value={filters.category}
                    onValueChange={(value) => {
                      const category = NOTIFICATION_CATEGORIES.find((item) => item === value);
                      if (value === 'all') void apply({ category: 'all', page: 1 });
                      else if (category) void apply({ category, page: 1 });
                    }}
                    options={[
                      { value: 'all', label: t('management.all') },
                      ...NOTIFICATION_CATEGORIES.map((value) => ({
                        value,
                        label: t(`shell.notificationCategory.${value}`),
                      })),
                    ]}
                  />
                  <SelectField
                    presentation="toolbar"
                    label={t('notifications.state')}
                    value={filters.read}
                    onValueChange={(value) => {
                      if (value === 'all' || value === 'read' || value === 'unread')
                        void apply({ read: value, page: 1 });
                    }}
                    options={[
                      { value: 'all', label: t('management.all') },
                      { value: 'unread', label: t('management.unread') },
                      { value: 'read', label: t('management.isRead') },
                    ]}
                  />
                </>
              }
              reset={
                hasFilters ? (
                  <Action
                    variant="quiet"
                    size="sm"
                    leadingIcon={<X className="size-3.5" />}
                    onPress={resetFilters}
                  >
                    {t('identityProduct.clear')}
                  </Action>
                ) : null
              }
            />
          }
          bulk={
            listReady ? (
              <div className="flex flex-wrap items-center justify-between gap-3 bg-surface-muted/30 px-4 py-2">
                <div className="flex items-center gap-3">
                  <CheckboxField
                    label={t('notifications.selectPage')}
                    checked={Boolean(items.length) && selectedItems.length === items.length}
                    disabled={inbox.pending || !items.length}
                    onCheckedChange={(checked) =>
                      setSelectedIds(checked ? items.map((item) => item.id) : [])
                    }
                  />
                  {selectedItems.length ? (
                    <span className="text-xs font-medium text-ink-muted">
                      {t('pagePatterns.content.selected', { count: selectedItems.length })}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  {selectedItems.length ? (
                    <Action size="sm" variant="quiet" onPress={() => setSelectedIds([])}>
                      {t('identityProduct.clear')}
                    </Action>
                  ) : null}
                  <Action
                    size="sm"
                    variant="secondary"
                    disabled={inbox.pending || !selectedItems.some((item) => !item.read)}
                    onPress={() => {
                      const submittedSelection = selectedIds;
                      void markListRead(
                        selectedItems.filter((item) => !item.read).map((item) => item.id),
                      ).then(() =>
                        setSelectedIds((current) =>
                          current === submittedSelection ? [] : current,
                        ),
                      );
                    }}
                  >
                    {t('notifications.batch')}
                  </Action>
                </div>
              </div>
            ) : null
          }
          content={
            !listReady ? (
              <IdentityQueryState error={listError} retry={inbox.reload} />
            ) : items.length === 0 ? (
              <div className="p-6">
                <IdentityEmptyState
                  title={t('management.empty')}
                  description={t('notifications.description')}
                  clearLabel={hasFilters ? t('identityProduct.clear') : undefined}
                  onClear={hasFilters ? resetFilters : undefined}
                />
              </div>
            ) : (
              <ul data-reveal-items className="divide-y divide-border">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-start gap-3 p-4 transition-colors hover:bg-surface-muted/30"
                  >
                    <div className="pt-0.5">
                      <CheckboxField
                        label={t('notifications.selectItem', { name: item.title })}
                        checked={selectedIds.includes(item.id)}
                        onCheckedChange={(checked) =>
                          setSelectedIds((prior) =>
                            checked ? [...prior, item.id] : prior.filter((i) => i !== item.id),
                          )
                        }
                        disabled={inbox.pending}
                      />
                    </div>
                    <div className="min-w-0 flex-1 grid gap-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {!item.read ? (
                            <span
                              className="size-2 shrink-0 rounded-full bg-brand"
                              aria-hidden="true"
                            />
                          ) : null}
                          <RouteLink
                            className={item.read ? 'text-ink-muted' : 'font-semibold text-ink'}
                            target={route(
                              'notifications.detail',
                              {},
                              { query: { ...listLocation, id: item.id } },
                            )}
                          >
                            {item.title}
                          </RouteLink>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusPill tone={item.category === 'failure' ? 'danger' : 'neutral'}>
                            {t(`shell.notificationCategory.${item.category}`)}
                          </StatusPill>
                          {!item.read ? (
                            <Action
                              variant="quiet"
                              size="sm"
                              disabled={inbox.pending}
                              onPress={() => {
                                void markListRead([item.id]);
                              }}
                            >
                              {t('management.read')}
                            </Action>
                          ) : null}
                        </div>
                      </div>
                      <p className="text-xs tabular-nums text-ink-muted">
                        {timestamp(item.createdAt)}
                        {!item.read ? ` · ${t('management.unread')}` : ''}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )
          }
          pagination={
            listReady ? (
              <CollectionPagination
                summary={t('management.pagination', {
                  page: formatNumber(locale, page),
                  pages: formatNumber(locale, pages),
                  total: formatNumber(locale, inbox.total),
                })}
                pager={
                  <PaginationControl
                    label={t('notifications.messages')}
                    page={page}
                    totalPages={pages}
                    disabled={inbox.pending}
                    previousLabel={t('management.previous')}
                    nextLabel={t('management.next')}
                    getPageLabel={(p) => formatNumber(locale, p)}
                    onPageChange={(p) => apply({ page: p })}
                  />
                }
              />
            ) : null
          }
        />
      )}
      {id === undefined && !listAccessDenied && localFiltered.length ? (
        <Section
          title={t('notifications.localEvents')}
          description={t('notifications.localEventsHint')}
        >
          <div className="grid min-w-0 gap-3 p-5">
            <ul className="divide-y divide-border">
              {localFiltered.slice((localPage - 1) * 20, localPage * 20).map((item) => (
                <li key={item.id} className="grid min-w-0 gap-2 py-3">
                  <RouteLink
                    target={route(
                      'notifications.detail',
                      {},
                      { query: { ...listLocation, id: item.id } },
                    )}
                  >
                    {item.title}
                  </RouteLink>
                  <p className="text-sm text-ink-muted">{timestamp(item.createdAt)}</p>
                  {!item.read ? (
                    <Action
                      variant="quiet"
                      disabled={inbox.pending}
                      onPress={() => {
                        void markListRead([item.id]);
                      }}
                    >
                      {t('management.read')}
                    </Action>
                  ) : null}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-3">
              <Action
                variant="secondary"
                disabled={localPage <= 1}
                onPress={() => setLocalPage(localPage - 1)}
              >
                {t('management.previous')}
              </Action>
              <Action
                variant="secondary"
                disabled={localPage * 20 >= localFiltered.length}
                onPress={() => setLocalPage(localPage + 1)}
              >
                {t('management.next')}
              </Action>
            </div>
          </div>
        </Section>
      ) : null}
    </Page>
  );
}
