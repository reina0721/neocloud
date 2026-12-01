'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { useRegisterDirtySource } from '@neocloud/plugin-framework/leave-confirm';
import { Page, PageHeader, SectionBody } from '@neocloud/surface-foundation/layout';
import { Action } from '@neocloud/ui-adapter/action';
import { TabsView } from '@neocloud/ui-adapter/data-display';
import { SelectField, TextField } from '@neocloud/ui-adapter/form-field';
import { ConfirmDialog, DialogSurface } from '@neocloud/ui-adapter/overlays';
import { Panel } from '@neocloud/ui-adapter/panel';
import type {
  FilesystemSettings,
  FilesystemSettingsInput,
} from '../../../src/files/filesystem-settings';
import { FilesError } from '../../../src/files/model';
import { useFiles } from '../../../src/files/runtime';
import { CatalogFailure } from './catalog-failure';
import { useFileApplicationsEditor } from './file-applications-editor';
import { FileApplicationsPanel } from './file-applications-panel';
import { useFileIconRulesEditor } from './file-icon-rules-editor';
import { FileIconRulesPanel } from './file-icon-rules-panel';
import { PropertyDefinitionsPanel } from './property-definitions-panel';
import { useCatalogRequest } from './use-catalog-request';

const groups = [
  ['paginationGroup', ['pagination', 'maxPageSize']],
  ['files', ['textBytes', 'batchEntries']],
  ['versions', ['historyEnabled', 'historyPerFile']],
  ['reclamation', ['trashScanSeconds', 'blobScanSeconds', 'automaticBlob']],
] as const;
type Field = (typeof groups)[number][1][number];
const fields = groups.flatMap(([, keys]) => [...keys]);
const numericFields = [
  'maxPageSize',
  'textBytes',
  'batchEntries',
  'historyPerFile',
  'trashScanSeconds',
  'blobScanSeconds',
] as const;
const booleanFields = ['historyEnabled', 'automaticBlob'] as const;
type NumberField = (typeof numericFields)[number];
type Draft = Record<Field, string>;

const zh = {
  description: '管理文件操作、版本和存储回收参数。',
  files: '文件操作',
  paginationGroup: '文件列表',
  pagination: '文件列表分页方式',
  maxPageSize: '最大分页大小（项）',
  numbered: '页码分页',
  cursor: '游标分页',
  searchPagination: '文件搜索和高级筛选使用游标分页。',
  versions: '历史版本',
  reclamation: '回收任务',
  textBytes: '在线文本大小上限（字节）',
  batchEntries: '批量文件操作上限（项）',
  historyEnabled: '保留后续历史版本',
  historyPerFile: '每个文件的历史版本上限',
  trashScanSeconds: '回收站扫描间隔（秒）',
  blobScanSeconds: '文件 Blob 回收间隔（秒）',
  automaticBlob: '自动回收文件 Blob',
  inherit: '继承部署值',
  enabled: '开启',
  disabled: '关闭',
  pending: '已保存的参数等待服务重启。',
  noPending: '没有等待重启的参数。',
  saved: '参数已保存。',
  readonly: '当前账号只有查看权限。',
  trashUnavailable: '回收站任务已由部署配置禁用。',
  blobUnavailable: '部署配置已禁用 Blob 定时回收任务。启用任务后才会应用已保存的自动回收设置。',
  values: (active: string, fallback: string, next: string) =>
    `当前 ${active} · 部署 ${fallback} · 已保存 ${next}`,
  range: (min: number, max: number) => `请输入 ${min} 至 ${max} 之间的整数，或留空以继承。`,
  reset: '全部恢复继承',
  save: '保存参数',
  confirm: '确认保存文件系统参数',
  confirmHint: '保存不会重启服务。应用实例启动时按部署配置加载这些参数。',
  autoHint: '开启自动回收后，超过保护期且失去全部引用的对象将按计划永久清理。',
  failure: '保存失败。请核对输入或稍后重试。',
  conflict: '其他管理员已保存新的参数。请读取最新版本后继续编辑。',
  reloadLatest: '读取最新参数',
  reloadTitle: '读取最新版本并替换草稿？',
  reloadHint: '读取成功后会用最新参数替换当前草稿。',
  reloadFailed: '暂时无法读取最新参数。草稿已保留，可以重试。',
};
const en: typeof zh = {
  description: 'Manage file operations, versions, and reclamation.',
  files: 'File operations',
  paginationGroup: 'File listing',
  pagination: 'File list pagination',
  maxPageSize: 'Maximum page size (items)',
  numbered: 'Numbered pages',
  cursor: 'Cursor pages',
  searchPagination: 'File search and advanced filters use cursor pagination.',
  versions: 'Version history',
  reclamation: 'Reclamation tasks',
  textBytes: 'Online text limit (bytes)',
  batchEntries: 'Batch file limit (items)',
  historyEnabled: 'Keep future file versions',
  historyPerFile: 'Historical versions per file',
  trashScanSeconds: 'Trash scan interval (seconds)',
  blobScanSeconds: 'Blob reclamation interval (seconds)',
  automaticBlob: 'Automatically reclaim blobs',
  inherit: 'Inherit deployment value',
  enabled: 'On',
  disabled: 'Off',
  pending: 'Saved settings are waiting for a restart.',
  noPending: 'No settings are waiting for a restart.',
  saved: 'Settings saved.',
  readonly: 'Your account has read-only access.',
  trashUnavailable: 'Trash scanning is disabled in the deployment configuration.',
  blobUnavailable:
    'The deployment configuration disables the scheduled blob reclamation task. The saved automatic setting applies once the task is enabled.',
  values: (active, fallback, next) => `Active ${active} · Deployment ${fallback} · Saved ${next}`,
  range: (min, max) => `Enter an integer from ${min} to ${max}, or leave blank to inherit.`,
  reset: 'Inherit all deployment values',
  save: 'Save settings',
  confirm: 'Confirm file system settings',
  confirmHint:
    'Saving does not restart the service. A new application instance loads settings according to the deployment configuration.',
  autoHint:
    'Automatic reclamation permanently removes unreferenced objects once the grace period has elapsed.',
  failure: 'Could not save the settings. Check the values and try again.',
  conflict: 'Another administrator saved new settings. Read the latest version to continue.',
  reloadLatest: 'Read latest settings',
  reloadTitle: 'Read the latest version and replace your draft?',
  reloadHint: 'Your draft will be replaced after the latest settings are read.',
  reloadFailed: 'Could not read the latest settings. Your draft is still here. Try again.',
};

function toDraft(overrides: FilesystemSettingsInput['overrides']): Draft {
  return Object.fromEntries(
    fields.map((field) => [field, String(overrides[field] ?? '')]),
  ) as Draft;
}

function numberBounds(field: NumberField, defaults: FilesystemSettings['defaults']) {
  return field === 'trashScanSeconds' || field === 'blobScanSeconds'
    ? { min: 60, max: 86400 }
    : { min: 1, max: defaults[field] };
}

type FilesystemEditor = Readonly<{
  view: FilesystemSettings;
  draft: Draft;
  saved: boolean;
  conflict: boolean;
  reloadFailed: boolean;
}>;

function filesystemEditor(view: FilesystemSettings, saved = false): FilesystemEditor {
  return { view, draft: toDraft(view.overrides), saved, conflict: false, reloadFailed: false };
}

function hasDraftChanges({ view, draft }: FilesystemEditor) {
  const saved = toDraft(view.overrides);
  return fields.some((key) => draft[key] !== saved[key]);
}

function FilesystemSettingsForm({
  editor,
  onEditorChange,
  saving,
  onSaving,
  onAccessLost,
  labels,
}: {
  editor: FilesystemEditor;
  onEditorChange: (next: FilesystemEditor) => void;
  saving: boolean;
  onSaving: (saving: boolean) => void;
  onAccessLost: () => void;
  labels: typeof zh;
}) {
  const files = useFiles();
  const { t } = useFrontendTranslation();
  const { view, draft, saved, conflict, reloadFailed } = editor;
  const [confirm, setConfirm] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const readRequest = useRef<AbortController | null>(null);
  const conflictBanner = useRef<HTMLParagraphElement>(null);
  const focusConflict = useRef(false);
  useEffect(() => () => readRequest.current?.abort(), []);
  useEffect(() => {
    if (conflict && focusConflict.current) {
      focusConflict.current = false;
      conflictBanner.current?.focus();
    }
  }, [conflict]);
  const dirty = hasDraftChanges(editor);
  const invalidFields = numericFields.filter((key) => {
    const raw = draft[key];
    const { min, max } = numberBounds(key, view.defaults);
    return raw !== '' && (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max);
  });
  const busy = saving || reloading;
  const fieldsDisabled = !view.canSave || busy;
  const canSubmit = !fieldsDisabled && dirty && invalidFields.length === 0 && !conflict;

  async function reload() {
    if (busy || readRequest.current) return;
    const request = new AbortController();
    readRequest.current = request;
    setReloading(true);
    onEditorChange({ ...editor, reloadFailed: false });
    try {
      const latest = await files.readFilesystemSettings(request.signal);
      if (request.signal.aborted) return;
      if (latest.revision < view.revision || (conflict && latest.revision === view.revision)) {
        onEditorChange({ ...editor, reloadFailed: true });
        return;
      }
      onEditorChange(filesystemEditor(latest));
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof FilesError && ['unauthenticated', 'forbidden'].includes(error.code))
        onAccessLost();
      else onEditorChange({ ...editor, reloadFailed: true });
    } finally {
      if (readRequest.current === request) readRequest.current = null;
      if (!request.signal.aborted) setReloading(false);
    }
  }

  function requestReload() {
    if (dirty) setConfirmReload(true);
    else void reload();
  }

  const save = async () => {
    if (!canSubmit) return;
    const overrides: FilesystemSettingsInput['overrides'] = {};
    if (draft.pagination === 'cursor' || draft.pagination === 'numbered')
      overrides.pagination = draft.pagination;
    for (const key of numericFields) {
      if (draft[key] !== '') overrides[key] = Number(draft[key]);
    }
    for (const key of booleanFields) {
      if (draft[key] !== '') overrides[key] = draft[key] === 'true';
    }
    onSaving(true);
    try {
      const updated = await files.saveFilesystemSettings({ revision: view.revision, overrides });
      onEditorChange(filesystemEditor(updated, true));
    } catch (error) {
      if (error instanceof FilesError && error.code === 'conflict') {
        focusConflict.current = true;
        onEditorChange({ ...editor, conflict: true });
        setConfirm(false);
        return;
      }
      throw error;
    } finally {
      onSaving(false);
    }
  };

  const display = (value: FilesystemSettings['active'][Field]) => {
    if (typeof value === 'string') return labels[value];
    if (typeof value === 'number') return String(value);
    return value ? labels.enabled : labels.disabled;
  };
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>{labels.description}</p>
        <Action
          variant="secondary"
          disabled={busy}
          loading={reloading}
          onPress={requestReload}
        >
          {conflict ? labels.reloadLatest : t('files.refresh')}
        </Action>
      </div>
      <p role="status" className="text-sm text-ink-muted">
        {saved ? `${labels.saved} ` : ''}
        {view.pendingRestart ? labels.pending : labels.noPending}
      </p>
      {!view.canSave ? <p>{labels.readonly}</p> : null}
      {conflict ? (
        <p ref={conflictBanner} role="alert" tabIndex={-1} className="text-sm text-danger">
          {labels.conflict}
        </p>
      ) : null}
      {reloadFailed ? <p role="alert">{labels.reloadFailed}</p> : null}
      <form
        className="min-w-0 space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSubmit) setConfirm(true);
        }}
      >
        {groups.map(([title, keys]) => (
          <Panel key={title} className="surface-route-region">
            <SectionBody>
              <div className="min-w-0 max-w-md space-y-4">
                <h2 className="text-lg font-semibold">{labels[title]}</h2>
                {title === 'paginationGroup' ? (
                  <p className="text-sm text-ink-muted">{labels.searchPagination}</p>
                ) : null}
                {title === 'reclamation' && !view.trashSchedulerAvailable ? (
                  <p className="text-sm text-ink-muted">{labels.trashUnavailable}</p>
                ) : null}
                {title === 'reclamation' && !view.blobSchedulerAvailable ? (
                  <p className="text-sm text-ink-muted">{labels.blobUnavailable}</p>
                ) : null}
                {keys.map((key) => {
                  const hint = labels.values(
                    display(view.active[key]),
                    display(view.defaults[key]),
                    display(view.configured[key]),
                  );
                  const update = (value: string) =>
                    onEditorChange({ ...editor, draft: { ...draft, [key]: value }, saved: false });
                  if (key === 'pagination') {
                    return (
                      <SelectField
                        key={key}
                        label={labels[key]}
                        hint={hint}
                        value={draft[key] || 'inherit'}
                        disabled={fieldsDisabled}
                        options={[
                          { value: 'inherit', label: labels.inherit },
                          { value: 'numbered', label: labels.numbered },
                          { value: 'cursor', label: labels.cursor },
                        ]}
                        onValueChange={(value) => update(value === 'inherit' ? '' : value)}
                      />
                    );
                  }
                  if (key === 'historyEnabled' || key === 'automaticBlob') {
                    return (
                      <SelectField
                        key={key}
                        label={labels[key]}
                        hint={hint}
                        value={draft[key] || 'inherit'}
                        disabled={fieldsDisabled}
                        options={[
                          { value: 'inherit', label: labels.inherit },
                          {
                            value: 'true',
                            label: labels.enabled,
                            disabled: key === 'historyEnabled' && !view.defaults.historyEnabled,
                          },
                          { value: 'false', label: labels.disabled },
                        ]}
                        onValueChange={(value) => update(value === 'inherit' ? '' : value)}
                      />
                    );
                  }
                  const { min, max } = numberBounds(key, view.defaults);
                  return (
                    <TextField
                      key={key}
                      label={labels[key]}
                      hint={hint}
                      inputMode="numeric"
                      value={draft[key]}
                      disabled={fieldsDisabled}
                      maxLength={12}
                      placeholder={labels.inherit}
                      {...(invalidFields.includes(key) ? { error: labels.range(min, max) } : {})}
                      onChange={(event) => update(event.target.value)}
                    />
                  );
                })}
              </div>
            </SectionBody>
          </Panel>
        ))}
        {view.canSave ? (
          <div className="flex flex-wrap gap-2">
            <Action type="submit" disabled={!canSubmit}>
              {labels.save}
            </Action>
            <Action
              variant="secondary"
              disabled={fieldsDisabled}
              onPress={() => onEditorChange({ ...editor, draft: toDraft({}), saved: false })}
            >
              {labels.reset}
            </Action>
          </div>
        ) : null}
      </form>
      {confirm ? (
        <DialogSurface
          isOpen
          triggerLabel={labels.confirm}
          title={labels.confirm}
          description={labels.confirmHint}
          cancelLabel={t('files.cancel')}
          confirmLabel={labels.save}
          confirmDisabled={!canSubmit}
          failureMessage={labels.failure}
          onOpenChange={(open) => {
            if (!open) setConfirm(false);
          }}
          onConfirm={save}
        >
          {draft.automaticBlob === 'true' ||
          (draft.automaticBlob === '' && view.defaults.automaticBlob) ? (
            <p>{view.blobSchedulerAvailable ? labels.autoHint : labels.blobUnavailable}</p>
          ) : null}
        </DialogSurface>
      ) : null}
      {confirmReload ? (
        <ConfirmDialog
          isOpen
          triggerLabel={labels.reloadLatest}
          title={labels.reloadTitle}
          description={labels.reloadHint}
          impact={labels.description}
          cancelLabel={t('files.cancel')}
          confirmLabel={labels.reloadLatest}
          failureMessage={labels.reloadFailed}
          onOpenChange={(open) => {
            if (!open) setConfirmReload(false);
          }}
          onConfirm={reload}
        />
      ) : null}
    </>
  );
}

export function FilesystemSettingsPage() {
  const files = useFiles();
  const { t, locale } = useFrontendTranslation();
  const chinese = locale.startsWith('zh');
  const labels = chinese ? zh : en;
  const title = t('systemTools.nav.filesystem');
  const state = useCatalogRequest(
    useCallback((signal) => files.readFilesystemSettings(signal), [files]),
  );
  const [selectedTab, setSelectedTab] = useState('parameters');
  const applications = useFileApplicationsEditor(selectedTab === 'file-applications');
  const icons = useFileIconRulesEditor(selectedTab === 'icons');
  // 标签页会卸载面板。草稿属于当前文件系统页面，按已读快照隔离。
  const [retained, setRetained] = useState<{
    initial: FilesystemSettings;
    editor: FilesystemEditor;
  }>();
  const [saving, setSaving] = useState(false);
  const initial = state.result && 'value' in state.result ? state.result.value : undefined;
  const editor = initial
    ? retained?.initial === initial
      ? retained.editor
      : filesystemEditor(initial)
    : undefined;
  useRegisterDirtySource({
    pageId: 'system-tools.filesystem-settings',
    message: () => t('identityProduct.unsaved'),
    isDirty: () => Boolean(editor && hasDraftChanges(editor)) || applications.dirty || icons.dirty,
    isSubmitting: () => saving || applications.saving || icons.saving,
  });
  const parameters = (
    <div className="min-w-0 space-y-4">
      {!state.result ? <p role="status">{t('administration.loading')}</p> : null}
      {state.result && 'error' in state.result ? (
        <CatalogFailure error={state.result.error} retry={state.refresh} />
      ) : null}
      {initial && editor ? (
        <FilesystemSettingsForm
          editor={editor}
          onEditorChange={(next) => setRetained({ initial, editor: next })}
          saving={saving}
          onSaving={setSaving}
          onAccessLost={() => {
            setRetained(undefined);
            state.refresh();
          }}
          labels={labels}
        />
      ) : null}
    </div>
  );
  return (
    <Page>
      <PageHeader
        title={title}
        description={
          chinese
            ? '管理文件系统参数、文件应用与全局属性。'
            : 'Manage file system settings, file applications, and global properties.'
        }
      />
      <TabsView
        label={title}
        selectedId={selectedTab}
        onSelectionChange={(tab) => {
          if (selectedTab !== tab) {
            if (tab === 'file-applications') applications.refresh();
            if (tab === 'icons') icons.refresh();
          }
          setSelectedTab(tab);
        }}
        items={[
          {
            id: 'parameters',
            label: chinese ? '参数设置' : 'Settings',
            content: parameters,
          },
          {
            id: 'icons',
            label: chinese ? '文件图标' : 'File icons',
            content: <FileIconRulesPanel state={icons} />,
          },
          {
            id: 'file-applications',
            label: chinese ? '文件浏览应用' : 'File applications',
            content: <FileApplicationsPanel state={applications} />,
          },
          {
            id: 'properties',
            label: chinese ? '自定义属性' : 'Custom properties',
            content: <PropertyDefinitionsPanel />,
          },
        ]}
      />
    </Page>
  );
}
