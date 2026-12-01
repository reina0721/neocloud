'use client';
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { formatDate, formatNumber, useFrontendTranslation } from '@neocloud/i18n';
import { Page, PageHeader } from '@neocloud/surface-foundation/layout';
import {
  Collection,
  CollectionPagination,
  CollectionQuery,
  type CollectionActiveFilter,
} from '@neocloud/surface-foundation/collection';
import {
  CollectionToolbar,
  type ColumnSettingsText,
  type DensityLevel,
} from '@neocloud/surface-foundation/collection-tools';
import { normalizeColumnLayout, toCsv, type CsvColumn } from '@neocloud/core';
import { Action } from '@neocloud/ui-adapter/action';
import { IconAction } from '@neocloud/ui-adapter/icon-action';
import { PaginationControl } from '@neocloud/ui-adapter/navigation';
import { DataTable, type DataColumn } from '@neocloud/ui-adapter/data-display';
import { SelectField, CheckboxField } from '@neocloud/ui-adapter/form-field';
import { ConfirmDialog } from '@neocloud/ui-adapter/overlays';
import { useFeedback } from '@neocloud/ui-adapter/feedback-context';
import type { BatchStatusResult } from '@neocloud/surface/identity/runtime';
import { SearchBox } from '@neocloud/ui-adapter/search-box';
import { StateSurface } from '@neocloud/ui-adapter/state-surface';
import { StatusPill } from '@neocloud/ui-adapter/status-pill';
import { NavigationIcon } from '@neocloud/surface/icon-presentation';
import { Plus, RefreshCw, UserCheck, UserX } from '../../../src/action-icons';
import {
  useIdentityPort,
  IdentityError,
  defaultUserQuery,
  type UserQuery,
  type DirectoryUser,
} from '@neocloud/surface/identity/runtime';
import { route, RouteLink, usePluginNavigation } from '@neocloud/plugin-framework/plugin';
import { usePreferencesPort } from '@neocloud/plugin-framework/preferences';
import { rehydrateStore } from '@neocloud/state-foundation';
import type { Preferences } from '@neocloud/surface/preferences-model';
import { useIdentityQuery } from '../../../src/identity/use-query';
import { userQuerySchema } from '../../../src/identity/model';
import {
  IdentityQueryState,
  IdentityModeNotice,
  IdentityMutationError,
} from '../../../src/identity/query-state';
import { useUsersColumnLayoutStore } from '../stores/column-layout';
import { userListContext, userListParameters } from './user-list-context';
import { browserCsvExport } from './csv-export';

type DirectoryIdentity = Readonly<{
  accountId: string | null;
  port: ReturnType<typeof useIdentityPort>;
}>;

type DirectoryScope = DirectoryIdentity & Readonly<{ location: string }>;

type DirectoryState = Readonly<{
  scope: DirectoryScope;
  search: string;
  searchTooLong: boolean;
  filterError: IdentityError | null;
  advancedOpen: boolean;
  selected: readonly string[];
  batchNames: ReadonlyMap<string, string>;
  batchResult: BatchStatusResult | null;
  batchTarget: 'active' | 'disabled' | null;
  batchPending: boolean;
  columnOverride: readonly string[] | null;
}>;

function initialDirectoryState(scope: DirectoryScope, search: string): DirectoryState {
  return {
    scope,
    search,
    searchTooLong: false,
    filterError: null,
    advancedOpen: false,
    selected: [],
    batchNames: new Map(),
    batchResult: null,
    batchTarget: null,
    batchPending: false,
    columnOverride: null,
  };
}

export function UsersPage({
  location,
  query,
}: Readonly<{ location: string; query: UserQuery | null }>) {
  const titleId = useId();
  const searchErrorId = useId();
  const port = useIdentityPort();
  const { t, locale } = useFrontendTranslation();
  const { notify } = useFeedback();
  const navigation = usePluginNavigation();
  const preferencesPort = usePreferencesPort<Preferences>();
  const preferences = preferencesPort.getSnapshot();
  // 表格密度 / 列布局记忆：订阅偏好（Host port 可读写，写入即持久化到偏好 store）。
  const tableDensity = useSyncExternalStore(
    (onChange) => preferencesPort.subscribe(onChange),
    () => preferencesPort.getSnapshot().dataDisplay.tableDensity,
    () => preferencesPort.getSnapshot().dataDisplay.tableDensity,
  );
  const rememberColumnLayout = useSyncExternalStore(
    (onChange) => preferencesPort.subscribe(onChange),
    () => preferencesPort.getSnapshot().dataDisplay.rememberColumnLayout,
    () => preferencesPort.getSnapshot().dataDisplay.rememberColumnLayout,
  );
  const selectionControl = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const result = useIdentityQuery(`users:${JSON.stringify(query)}`, async (service) => {
    if (!query) throw new IdentityError('validation');
    const access = await service.access();
    if (!access.permissions.includes('users.read')) throw new IdentityError('forbidden');
    const [page, roles] = await Promise.all([
      service.list(query),
      access.permissions.includes('roles.read') ? service.roles() : [],
    ]);
    return { access, page, roles };
  });
  const { accountId } = result;
  const [directory, setDirectory] = useState(() =>
    initialDirectoryState({ port, accountId, location }, query?.q ?? ''),
  );
  const {
    scope,
    search,
    searchTooLong,
    filterError,
    advancedOpen,
    selected,
    batchNames,
    batchResult,
    batchTarget,
    batchPending,
    columnOverride,
  } = directory;
  if (scope.location !== location || scope.port !== port || scope.accountId !== accountId) {
    setDirectory(initialDirectoryState({ port, accountId, location }, query?.q ?? ''));
  }
  function updateDirectory(
    update:
      | Partial<Omit<DirectoryState, 'scope'>>
      | ((current: DirectoryState) => Partial<Omit<DirectoryState, 'scope'>>),
  ) {
    setDirectory((current) =>
      current.scope === scope
        ? { ...current, ...(typeof update === 'function' ? update(current) : update) }
        : current,
    );
  }
  const batchLock = useRef<DirectoryScope | null>(null);
  useLayoutEffect(
    () => () => {
      if (batchLock.current === scope) batchLock.current = null;
    },
    [scope],
  );
  const data = result.loading ? null : result.data;
  const readDenied = result.error?.code === 'forbidden' || result.error?.code === 'unauthenticated';
  const [confirmedRead, setConfirmedRead] = useState<DirectoryIdentity | null>(null);
  const sameReader = confirmedRead?.port === port && confirmedRead.accountId === accountId;
  if (data && accountId && !sameReader) setConfirmedRead({ port, accountId });
  else if (confirmedRead && (!sameReader || readDenied || !query)) {
    setConfirmedRead(null);
    if (sameReader && readDenied) {
      setDirectory(initialDirectoryState({ port, accountId, location }, query?.q ?? ''));
    }
  }
  // 等待新结果时仅保留同一身份此前获准使用的查询区，不复用旧行或旧权限动作。
  const showCollection = data || (sameReader && !readDenied);
  const canUpdateStatus = data?.access.permissions.includes('users.status');

  function apply(patch: Partial<UserQuery>) {
    if (patch.q !== undefined && !userQuerySchema.shape.q.safeParse(patch.q).success) {
      updateDirectory({ searchTooLong: true, filterError: null });
      return;
    }
    updateDirectory({ searchTooLong: false, filterError: null });
    try {
      const parsed = userQuerySchema.safeParse({ ...(query ?? defaultUserQuery), ...patch });
      if (!parsed.success) {
        updateDirectory({ filterError: new IdentityError('validation') });
        return;
      }
      const next = parsed.data;
      navigation.navigate(
        route(
          'users',
          {},
          {
            query: userListParameters(next),
          },
        ),
      );
    } catch (error) {
      updateDirectory({
        filterError: error instanceof IdentityError ? error : new IdentityError('unavailable'),
      });
    }
  }
  const clear = () => {
    searchInput.current?.focus();
    updateDirectory({ search: '', searchTooLong: false, filterError: null });
    navigation.navigate(route('users'));
  };
  const selectedUsers = data?.page.items.filter((user) => selected.includes(user.id)) ?? [];
  async function submitBatch() {
    if (!canUpdateStatus || !batchTarget || batchLock.current === scope || !selectedUsers.length)
      return;
    batchLock.current = scope;
    updateDirectory({
      batchPending: true,
      batchNames: new Map(selectedUsers.map((user) => [user.id, user.name])),
    });
    try {
      const response = await port.batchStatus({
        status: batchTarget,
        items: selectedUsers.map(({ id, version }) => ({ id, version })),
      });
      updateDirectory({
        batchResult: response,
        selected: response.items.filter((item) => !item.success).map((item) => item.id),
        batchTarget: null,
      });
      if (batchLock.current === scope) result.reload();
    } catch (error) {
      updateDirectory({
        filterError: error instanceof IdentityError ? error : new IdentityError('unavailable'),
      });
      throw error;
    } finally {
      if (batchLock.current === scope) batchLock.current = null;
      updateDirectory({ batchPending: false });
    }
  }
  const roleLabel = (id: string) =>
    ['administrator', 'operator', 'viewer'].includes(id)
      ? t(`identityProduct.roleNames.${id}`)
      : (data?.roles.find((role) => role.id === id)?.name ?? id);
  const status = (user: DirectoryUser) => (
    <StatusPill tone={user.status === 'active' ? 'success' : 'neutral'}>
      {t(`identityProduct.${user.status}`)}
    </StatusPill>
  );
  const listContext = userListContext(query);
  const detailLink = (user: DirectoryUser) => (
    <RouteLink
      target={route(
        'users.detail',
        {},
        {
          query: {
            id: user.id,
            ...(listContext ? { list: listContext } : {}),
          },
        },
      )}
    >
      {user.name}
    </RouteLink>
  );
  const columns: readonly DataColumn<DirectoryUser>[] = [
    {
      id: 'name',
      label: t('identityProduct.name'),
      rowHeader: true,
      sortable: true,
      render: detailLink,
    },
    {
      id: 'email',
      label: t('identityProduct.email'),
      sortable: true,
      render: (user) => user.email,
    },
    { id: 'status', label: t('identityProduct.status'), render: status },
    {
      id: 'roles',
      label: t('identityProduct.roles'),
      render: (user) => user.roleIds.map(roleLabel).join(' / '),
    },
    {
      id: 'createdAt',
      label: t('users.createdAt'),
      sortable: true,
      render: (user) =>
        formatDate(
          locale,
          user.createdAt,
          preferences.localeRegion.timeZone === 'auto'
            ? {}
            : { timeZone: preferences.localeRegion.timeZone },
        ),
    },
  ];
  // 列设置：用户目录列显隐/顺序按登录用户持久化（users 插件私有 store），
  // 恢复时 normalizeColumnLayout 过滤退役列并把姓名标识列固定在首位。
  const userId = data?.access.user.id;
  const savedColumnLayout = useUsersColumnLayoutStore((state) =>
    userId ? state.layouts[userId] : undefined,
  );
  useEffect(() => {
    rehydrateStore(useUsersColumnLayoutStore);
  }, []);
  const mandatoryColumns = new Set(['name']);
  const canonicalColumnIds = columns.map((column) => column.id);
  const visibleColumnIds =
    columnOverride ??
    normalizeColumnLayout(
      canonicalColumnIds,
      rememberColumnLayout ? savedColumnLayout?.visibleOrder : undefined,
      mandatoryColumns,
    );
  const visibleColumns = visibleColumnIds.flatMap((id) => {
    const column = columns.find((item) => item.id === id);
    return column ? [column] : [];
  });
  const persistColumnOrder = (order: readonly string[]) => {
    updateDirectory({ columnOverride: order });
    if (!userId || !rememberColumnLayout) return;
    useUsersColumnLayoutStore.getState().saveLayout(userId, { visibleOrder: order });
  };
  const resetColumnOrder = () => {
    updateDirectory({ columnOverride: null });
    if (userId) useUsersColumnLayoutStore.getState().resetLayout(userId);
  };
  const columnSettingsText: ColumnSettingsText = {
    title: t('users.columnSettingsTitle'),
    description: t('users.columnSettingsDescription'),
    mandatory: t('users.columnMandatory'),
    reset: t('users.columnReset'),
    close: t('users.columnClose'),
    moveUp: (columnLabel) => t('users.columnMoveUp', { column: columnLabel }),
    moveDown: (columnLabel) => t('users.columnMoveDown', { column: columnLabel }),
  };
  // 密度走正式 Preferences Port（Host 提供读写实现）：写入即持久化到偏好 store。
  const changeDensity = (value: DensityLevel) => {
    const outcome = preferencesPort.updateCategory('dataDisplay', { tableDensity: value });
    if (!outcome.ok) notify({ title: t('users.densityFailure'), tone: 'danger' });
  };
  const timeZone = preferences.localeRegion.timeZone;
  const csvColumns: readonly CsvColumn[] = [
    { id: 'name', label: t('identityProduct.name') },
    { id: 'email', label: t('identityProduct.email') },
    { id: 'status', label: t('identityProduct.status') },
    { id: 'roles', label: t('identityProduct.roles') },
    { id: 'createdAt', label: t('users.createdAt') },
  ];
  const exportCsv = async (users: readonly DirectoryUser[], fileName: string) => {
    try {
      const rows = users.map((user) => ({
        name: user.name,
        email: user.email,
        status: t(`identityProduct.${user.status}`),
        roles: user.roleIds.map(roleLabel).join(' / '),
        createdAt: formatDate(locale, user.createdAt, timeZone === 'auto' ? {} : { timeZone }),
      }));
      await browserCsvExport.downloadCsv(fileName, toCsv(rows, csvColumns));
      notify({ title: t('users.exportSuccess', { count: users.length }), tone: 'success' });
    } catch {
      notify({ title: t('users.exportFailure'), tone: 'danger' });
    }
  };
  const activeFilters: readonly CollectionActiveFilter[] = query
    ? [
        ...(query.q
          ? [
              {
                id: 'q',
                label: `${t('users.search')}: ${query.q}`,
                onRemove: () => {
                  updateDirectory({ search: '' });
                  apply({ q: '', page: 1 });
                },
              },
            ]
          : []),
        ...(query.status !== 'all'
          ? [
              {
                id: 'status',
                label: `${t('identityProduct.status')}: ${t(`identityProduct.${query.status}`)}`,
                onRemove: () => apply({ status: 'all', page: 1 }),
              },
            ]
          : []),
        ...(query.roleId !== 'all'
          ? [
              {
                id: 'roleId',
                label: `${t('identityProduct.roles')}: ${roleLabel(query.roleId)}`,
                onRemove: () => apply({ roleId: 'all', page: 1 }),
              },
            ]
          : []),
      ]
    : [];
  const pages = Math.max(1, Math.ceil((data?.page.total ?? 0) / (query?.pageSize ?? 20)));
  const hasActiveQuery =
    query !== null &&
    (activeFilters.length > 0 ||
      query.sort !== defaultUserQuery.sort ||
      query.direction !== defaultUserQuery.direction ||
      query.pageSize !== defaultUserQuery.pageSize ||
      query.page !== defaultUserQuery.page);
  const empty = (
    <StateSurface
      state="empty"
      icon={<NavigationIcon iconId="identity" />}
      title={t('users.empty')}
      description={t('users.emptyDescription')}
      actionLabel={t('identityProduct.clear')}
      onAction={clear}
    />
  );
  return (
    <Page density="compact">
      <PageHeader
        density="compact"
        title={t('users.title')}
        titleId={titleId}
        actions={
          data?.access.permissions.includes('users.create') &&
          (port.mode === 'mock' || data.access.permissions.includes('roles.read')) ? (
            <RouteLink
              target={route('users.create')}
              presentation="action"
              variant="primary"
              size="sm"
              className="max-md:min-h-control"
              leadingIcon={<Plus className="size-4" />}
            >
              {t('users.create')}
            </RouteLink>
          ) : undefined
        }
      />
      <IdentityModeNotice mode={port.mode} />
      <IdentityMutationError error={filterError} />
      {!readDenied && batchResult ? (
        <ul
          aria-live="polite"
          className="grid gap-1 rounded-control bg-surface-muted/50 px-3 py-2 text-sm"
        >
          {batchResult.items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-medium">{batchNames.get(item.id) ?? item.id}:</span>
              <span className={item.success ? 'text-success' : 'text-danger'}>
                {item.success
                  ? t('users.batchSuccess')
                  : t(
                      item.reason
                        ? `identityProduct.reasons.${item.reason}`
                        : `identityProduct.errors.${item.code}`,
                    )}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {!query ? (
        <StateSurface
          state="error"
          icon={<NavigationIcon iconId="identity" />}
          title={t('users.invalidQuery')}
          description={t('users.invalidQueryDescription')}
          actionLabel={t('identityProduct.clear')}
          onAction={clear}
        />
      ) : !showCollection ? (
        <IdentityQueryState error={result.error} retry={result.reload} />
      ) : (
        <Collection
          density="compact"
          labelledBy={titleId}
          title={t('users.collection')}
          query={
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              <div className="min-w-0 grow basis-96">
                <CollectionQuery
                  label={t('users.search')}
                  density="compact"
                  search={
                    <form
                      aria-describedby={searchTooLong ? searchErrorId : undefined}
                      onSubmit={(event) => {
                        event.preventDefault();
                        apply({ q: search, page: 1 });
                      }}
                    >
                      <SearchBox
                        label={t('users.search')}
                        placeholder={t('users.searchPlaceholder')}
                        submitLabel={t('users.search')}
                        value={search}
                        inputRef={searchInput}
                        onValueChange={(val) => {
                          updateDirectory({ search: val, searchTooLong: false });
                          if (!val && query.q) {
                            apply({ q: '', page: 1 });
                          }
                        }}
                      />
                      {searchTooLong ? (
                        <p id={searchErrorId} role="alert" className="mt-1 text-xs text-danger">
                          {t('users.searchTooLong', { limit: userQuerySchema.shape.q.maxLength })}
                        </p>
                      ) : null}
                    </form>
                  }
                  filters={
                    <>
                      <SelectField
                        presentation="toolbar"
                        label={t('identityProduct.status')}
                        value={query.status}
                        options={['all', 'active', 'disabled'].map((value) => ({
                          value,
                          label: t(`identityProduct.${value}`),
                        }))}
                        onValueChange={(value) => {
                          if (value === 'all' || value === 'active' || value === 'disabled')
                            apply({ status: value, page: 1 });
                        }}
                      />
                      <SelectField
                        presentation="toolbar"
                        label={t('identityProduct.roles')}
                        value={query.roleId}
                        disabled={!data}
                        options={[
                          { value: 'all', label: t('identityProduct.all') },
                          ...(data?.roles ?? []).map((role) => ({
                            value: role.id,
                            label: roleLabel(role.id),
                          })),
                        ]}
                        onValueChange={(roleId) => apply({ roleId, page: 1 })}
                      />
                    </>
                  }
                  advanced={
                    <div className="grid gap-3 sm:grid-cols-3">
                      <SelectField
                        label={t('users.sort')}
                        value={query.sort}
                        options={[
                          { value: 'name', label: t('identityProduct.name') },
                          { value: 'email', label: t('identityProduct.email') },
                          { value: 'createdAt', label: t('users.createdAt') },
                        ]}
                        onValueChange={(value) => {
                          if (value === 'name' || value === 'email' || value === 'createdAt')
                            apply({ sort: value, page: 1 });
                        }}
                      />
                      <SelectField
                        label={t('users.direction')}
                        value={query.direction}
                        options={[
                          { value: 'asc', label: t('users.ascending') },
                          { value: 'desc', label: t('users.descending') },
                        ]}
                        onValueChange={(value) => {
                          if (value === 'asc' || value === 'desc')
                            apply({ direction: value, page: 1 });
                        }}
                      />
                      <SelectField
                        label={t('users.pageSize')}
                        value={String(query.pageSize)}
                        options={[10, 20, 50].map((value) => ({
                          value: String(value),
                          label: formatNumber(locale, value),
                        }))}
                        onValueChange={(value) => {
                          if (value === '10' || value === '20' || value === '50')
                            apply({
                              pageSize: value === '10' ? 10 : value === '20' ? 20 : 50,
                              page: 1,
                            });
                        }}
                      />
                    </div>
                  }
                  advancedLabel={t('users.advancedFilters')}
                  advancedOpenLabel={t('users.advancedFiltersOpen')}
                  advancedOpen={advancedOpen}
                  onAdvancedOpenChange={(open) => updateDirectory({ advancedOpen: open })}
                  activeFilters={activeFilters}
                  activeFiltersLabel={t('users.activeFilters')}
                  {...(hasActiveQuery
                    ? {
                        onResetFilters: clear,
                        resetFiltersLabel: t('users.resetFilters'),
                      }
                    : {})}
                />
              </div>
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                {data ? (
                  <span className="text-xs text-ink-muted">
                    {t('users.count', { countFormatted: formatNumber(locale, data.page.total) })}
                  </span>
                ) : null}
                <IconAction
                  label={t('identityProduct.refresh')}
                  size="sm"
                  tooltip
                  loading={result.loading}
                  onPress={result.reload}
                >
                  <RefreshCw className="size-4" />
                </IconAction>
                {data && canUpdateStatus && data.page.items.length ? (
                  <>
                    <div ref={selectionControl} tabIndex={-1} className="shrink-0">
                      <CheckboxField
                        label={t('users.selectPage')}
                        checked={selectedUsers.length === data.page.items.length}
                        disabled={batchPending}
                        onCheckedChange={(checked) =>
                          updateDirectory({
                            selected: checked ? data.page.items.map((user) => user.id) : [],
                          })
                        }
                      />
                    </div>
                    {selectedUsers.length ? (
                      <>
                        <span aria-live="polite" className="text-xs font-semibold text-ink">
                          {t('users.selected', { count: selectedUsers.length })}
                        </span>
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <Action
                            size="sm"
                            variant="quiet"
                            onPress={() => {
                              updateDirectory({ selected: [] });
                              selectionControl.current?.focus();
                            }}
                          >
                            {t('identityProduct.clear')}
                          </Action>
                          <Action
                            size="sm"
                            variant="secondary"
                            disabled={batchPending}
                            leadingIcon={<UserCheck className="size-3.5" />}
                            onPress={() => updateDirectory({ batchTarget: 'active' })}
                          >
                            {t('users.batchEnable')}
                          </Action>
                          <Action
                            size="sm"
                            variant="secondary"
                            disabled={batchPending}
                            leadingIcon={<UserX className="size-3.5" />}
                            onPress={() => updateDirectory({ batchTarget: 'disabled' })}
                          >
                            {t('users.batchDisable')}
                          </Action>
                        </div>
                      </>
                    ) : null}
                  </>
                ) : null}
                {data ? (
                  <div className="min-w-0 max-w-full">
                    <CollectionToolbar
                      label={t('users.toolbar')}
                      inset="compact"
                      {...(!selectedUsers.length
                        ? {
                            columnSettings: {
                              triggerLabel: t('users.columnSettings'),
                              columns: columns.map((column) => ({
                                id: column.id,
                                label: column.label,
                                mandatory: column.id === 'name',
                              })),
                              visibleOrder: visibleColumnIds,
                              onChange: persistColumnOrder,
                              onReset: resetColumnOrder,
                              text: columnSettingsText,
                            },
                            density: {
                              label: t('users.density'),
                              value: tableDensity,
                              labels: {
                                compact: t('users.densityCompact'),
                                standard: t('users.densityStandard'),
                                comfortable: t('users.densityComfortable'),
                              },
                              onChange: changeDensity,
                            },
                          }
                        : {})}
                      {...(data.access.permissions.includes('users.read')
                        ? {
                            exportMenu: {
                              label: t('users.export'),
                              menuLabel: t('users.exportMenu'),
                              items: [
                                {
                                  id: 'page',
                                  label: t('users.exportPage', { count: data.page.items.length }),
                                  onSelect: () => void exportCsv(data.page.items, 'users-page.csv'),
                                },
                                ...(selectedUsers.length > 0
                                  ? [
                                      {
                                        id: 'selection',
                                        label: t('users.exportSelection', {
                                          count: selectedUsers.length,
                                        }),
                                        onSelect: () =>
                                          void exportCsv(selectedUsers, 'users-selection.csv'),
                                      },
                                    ]
                                  : []),
                              ],
                            },
                          }
                        : {})}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          }
          content={
            data ? (
              <div>
                <DataTable
                  label={t('users.collection')}
                  columns={visibleColumns}
                  rows={data.page.items}
                  {...(canUpdateStatus
                    ? {
                        selection: {
                          mode: 'multiple' as const,
                          // 只把当前页仍存在的选中项交给表格：刷新/翻页后自动剪除失效选择。
                          selectedIds: selectedUsers.map((user) => user.id),
                          onSelectionChange: (ids: readonly string[]) => {
                            if (!batchPending) updateDirectory({ selected: ids });
                          },
                        },
                      }
                    : {})}
                  emptyContent={empty}
                  density={tableDensity}
                  pinnedColumnIds={['name']}
                  rowSeparators={preferences.dataDisplay.rowSeparators}
                  stickyHeader={preferences.dataDisplay.stickyHeader}
                  sort={{
                    columnId: query.sort,
                    direction: query.direction === 'asc' ? 'ascending' : 'descending',
                    onSortChange: (columnId, direction) => {
                      if (columnId === 'name' || columnId === 'email' || columnId === 'createdAt')
                        apply({
                          sort: columnId,
                          direction: direction === 'ascending' ? 'asc' : 'desc',
                          page: 1,
                        });
                    },
                  }}
                />
              </div>
            ) : (
              <IdentityQueryState error={result.error} retry={result.reload} />
            )
          }
          narrowContent={
            data &&
            (data.page.items.length ? (
              <ul
                data-reveal-items
                className="divide-y divide-border"
                aria-label={t('users.collection')}
              >
                {data.page.items.map((user) => (
                  <li key={user.id} className="flex items-start gap-2 px-3 py-2">
                    {canUpdateStatus ? (
                      <div className="pt-0.5">
                        <CheckboxField
                          label={t('users.selectUser', { name: user.name })}
                          presentation="control-only"
                          checked={selected.includes(user.id)}
                          disabled={batchPending}
                          onCheckedChange={(checked) =>
                            updateDirectory(({ selected: prior }) => ({
                              selected: checked
                                ? [...prior, user.id]
                                : prior.filter((id) => id !== user.id),
                            }))
                          }
                        />
                      </div>
                    ) : null}
                    <div className="min-w-0 flex-1 grid gap-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">{detailLink(user)}</span>
                        {status(user)}
                      </div>
                      <p className="break-words text-sm text-ink-muted">{user.email}</p>
                      <p className="break-words text-sm text-ink-muted">
                        {user.roleIds.map(roleLabel).join(' / ')}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              empty
            ))
          }
          pagination={
            data && (pages > 1 || query.page > 1) ? (
              <CollectionPagination
                summary={t('users.page', {
                  page: formatNumber(locale, query.page),
                  pages: formatNumber(locale, pages),
                })}
                pager={
                  <PaginationControl
                    label={t('users.collection')}
                    page={query.page}
                    totalPages={pages}
                    disabled={result.loading}
                    previousLabel={t('users.previous')}
                    nextLabel={t('users.next')}
                    getPageLabel={(p) => formatNumber(locale, p)}
                    onPageChange={(p) => apply({ page: p })}
                  />
                }
              />
            ) : undefined
          }
        />
      )}
      <ConfirmDialog
        triggerLabel=""
        title={t('users.batchConfirm')}
        description={t('users.batchDescription', {
          count: selectedUsers.length,
          status: t(`identityProduct.${batchTarget ?? 'active'}`),
        })}
        impact={t('users.batchProtection')}
        cancelLabel={t('users.batchCancel')}
        confirmLabel={t('users.batchApply')}
        failureMessage={t('users.batchFailure')}
        isOpen={Boolean(canUpdateStatus && batchTarget)}
        onOpenChange={(open) => {
          if (!open) updateDirectory({ batchTarget: null });
        }}
        onConfirm={submitBatch}
      />
    </Page>
  );
}
