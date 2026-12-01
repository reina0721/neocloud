'use client';

import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { SelectField, TextField } from '@neocloud/ui-adapter/form-field';
import { ConfirmDialog, DialogSurface } from '@neocloud/ui-adapter/overlays';
import { Panel } from '@neocloud/ui-adapter/panel';
import { useEffect, useRef, useState } from 'react';
import {
  fileIconColorPattern,
  fileIconExtensionPattern,
  fileIconImageAllowed,
  fileIconShapes,
  type FileIconRule,
} from '../../../src/files/icon-rules';
import { FileGlyph } from '../../../src/files/icons';
import { FilesError } from '../../../src/files/model';
import { CatalogFailure } from './catalog-failure';
import {
  iconRulesReadDenied,
  type FileIconRulesEditor,
  type FileIconRulesEditorState,
} from './file-icon-rules-editor';

const zh = {
  title: '文件图标',
  description: '按文件扩展名设置图标。外部图像由用户浏览器请求，来源须允许跨源读取。',
  inherited: '当前使用内置规则',
  customized: '当前使用自定义规则',
  add: '添加图标',
  edit: '编辑图标',
  remove: '移除',
  restore: '恢复内置规则',
  save: '保存图标规则',
  apply: '应用到草稿',
  extensions: '扩展名列表',
  shape: '图标类型',
  light: '浅色图标颜色',
  dark: '深色图标颜色',
  image: '图像 URL',
  extensionHint: '用逗号或空格分隔，每行最多 24 个。',
  colorHint: '使用六位十六进制颜色。深色留空时使用浅色。',
  imageHint: '使用允许跨源读取的 HTTPS 图片地址。',
  extensionError: '扩展名无效或超过数量上限。',
  duplicate: '扩展名已在本行或其他规则中使用。',
  colorError: '请输入六位十六进制颜色。',
  imageError: '请输入合规的 HTTPS 图片地址。',
  readonly: '当前账号只有查看权限。',
  empty: '暂无扩展名图标规则。',
  changed: '草稿尚未保存。',
  saved: '文件图标规则已保存。',
  conflict: '图标规则的版本已变化。请读取最新规则后再保存。',
  failed: '保存图标规则失败。请检查输入或重试。',
  reloadLatest: '读取最新规则',
  reloadTitle: '用最新图标规则替换草稿？',
  reloadDescription: '读取成功后，当前草稿将替换为服务器上已保存的规则。',
  reloadImpact: '如果读取失败，当前草稿会保留。',
  reloadFailed: '暂时无法读取最新图标规则。请重试。',
  revisionStillStale: '服务器尚未返回最新图标规则。请重试。',
  draftRetained: '当前草稿已保留。',
  shapes: {
    file: '文件',
    text: '文档',
    image: '图片',
    video: '视频',
    audio: '音频',
    archive: '压缩包',
    code: '代码',
    pdf: 'PDF',
    spreadsheet: '表格',
    'image-url': '图像 URL',
  },
};
const en: typeof zh = {
  title: 'File icons',
  description:
    'Choose icons by file extension. External images are requested by the browser and require cross-origin access.',
  inherited: 'Using built-in rules',
  customized: 'Using custom rules',
  add: 'Add icon',
  edit: 'Edit icon',
  remove: 'Remove',
  restore: 'Restore built-in rules',
  save: 'Save icon rules',
  apply: 'Apply to draft',
  extensions: 'Extensions',
  shape: 'Icon type',
  light: 'Light icon color',
  dark: 'Dark icon color',
  image: 'Image URL',
  extensionHint: 'Separate up to 24 extensions with commas or spaces.',
  colorHint: 'Use a six-digit hex color. A blank dark color uses the light color.',
  imageHint: 'Use an HTTPS image URL that permits cross-origin access.',
  extensionError: 'Enter valid extensions within the limit.',
  duplicate: 'An extension is already used in this or another rule.',
  colorError: 'Enter a six-digit hex color.',
  imageError: 'Enter an allowed HTTPS image URL.',
  readonly: 'Your account has read-only access.',
  empty: 'No extension icon rules.',
  changed: 'Unsaved draft.',
  saved: 'File icon rules saved.',
  conflict: 'The icon rules revision changed. Read the latest rules before saving.',
  failed: 'Could not save icon rules. Check the values or try again.',
  reloadLatest: 'Read latest rules',
  reloadTitle: 'Replace the draft with the latest icon rules?',
  reloadDescription: 'If the read succeeds, the rules saved on the server will replace your draft.',
  reloadImpact: 'If the read fails, your draft will stay here.',
  reloadFailed: 'Could not read the latest icon rules. Try again.',
  revisionStillStale: 'The server has not returned the latest icon rules yet. Try again.',
  draftRetained: 'Your draft is still here.',
  shapes: {
    file: 'File',
    text: 'Document',
    image: 'Image',
    video: 'Video',
    audio: 'Audio',
    archive: 'Archive',
    code: 'Code',
    pdf: 'PDF',
    spreadsheet: 'Spreadsheet',
    'image-url': 'Image URL',
  },
};

function RuleEditor({
  initial,
  rules,
  labels,
  onClose,
  onApply,
}: {
  initial: FileIconRule | undefined;
  rules: readonly FileIconRule[];
  labels: typeof zh;
  onClose: () => void;
  onApply: (rule: FileIconRule) => void;
}) {
  const { t } = useFrontendTranslation();
  const [shape, setShape] = useState(initial?.shape ?? 'file');
  const [extensions, setExtensions] = useState(initial?.extensions.join(', ') ?? '');
  const [light, setLight] = useState(initial?.light ?? '');
  const [dark, setDark] = useState(initial?.dark ?? '');
  const [image, setImage] = useState(initial?.imageUrl ?? '');
  const normalized = extensions
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((ext) => ext.replace(/^\./, '').toLowerCase());
  const used = new Set(rules.flatMap((rule) => rule.extensions));
  const invalidExtensions =
    normalized.length > 24 || normalized.some((ext) => !fileIconExtensionPattern.test(ext));
  const duplicate =
    new Set(normalized).size !== normalized.length || normalized.some((ext) => used.has(ext));
  const isImage = shape === 'image-url';
  const lightColor = light.trim().toLowerCase();
  const darkColor = dark.trim().toLowerCase();
  const imageURL = image.trim();
  const invalidLight = !fileIconColorPattern.test(lightColor);
  const invalidDark = !!darkColor && !fileIconColorPattern.test(darkColor);
  const validImage = fileIconImageAllowed(imageURL);
  const valid =
    !!normalized.length &&
    !invalidExtensions &&
    !duplicate &&
    (isImage ? validImage : !invalidLight && !invalidDark);
  const rule: FileIconRule = {
    shape,
    extensions: normalized,
    ...(isImage
      ? { imageUrl: imageURL }
      : { light: lightColor, ...(darkColor ? { dark: darkColor } : {}) }),
  };
  return (
    <DialogSurface
      isOpen
      triggerLabel={labels.add}
      title={initial ? labels.edit : labels.add}
      description={labels.extensionHint}
      cancelLabel={t('files.cancel')}
      confirmLabel={labels.apply}
      confirmDisabled={!valid}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onConfirm={() => {
        if (valid) onApply(rule);
        return Promise.resolve();
      }}
    >
      <div className="min-w-0 space-y-4">
        <SelectField
          label={labels.shape}
          value={shape}
          options={fileIconShapes.map((value) => ({ value, label: labels.shapes[value] }))}
          onValueChange={(value) => {
            const selected = fileIconShapes.find((option) => option === value);
            if (selected) setShape(selected);
          }}
        />
        <TextField
          label={labels.extensions}
          value={extensions}
          maxLength={640}
          onChange={(event) => setExtensions(event.target.value)}
          {...(invalidExtensions || duplicate
            ? { error: invalidExtensions ? labels.extensionError : labels.duplicate }
            : {})}
        />
        {isImage ? (
          <TextField
            label={labels.image}
            value={image}
            maxLength={512}
            hint={labels.imageHint}
            onChange={(event) => setImage(event.target.value)}
            {...(image && !validImage ? { error: labels.imageError } : {})}
          />
        ) : (
          <>
            <TextField
              label={labels.light}
              value={light}
              maxLength={7}
              hint={labels.colorHint}
              onChange={(event) => setLight(event.target.value)}
              {...(light && invalidLight ? { error: labels.colorError } : {})}
            />
            <TextField
              label={labels.dark}
              value={dark}
              maxLength={7}
              onChange={(event) => setDark(event.target.value)}
              {...(invalidDark ? { error: labels.colorError } : {})}
            />
            {!invalidLight && !invalidDark ? (
              <FileGlyph kind="file" mediaType="" rule={rule} />
            ) : null}
          </>
        )}
      </div>
    </DialogSurface>
  );
}

function RulesEditor({
  editor,
  labels,
  state,
}: {
  editor: FileIconRulesEditor;
  labels: typeof zh;
  state: FileIconRulesEditorState;
}) {
  const { t } = useFrontendTranslation();
  const { files, view, draft, status } = editor;
  const [editing, setEditing] = useState<number>();
  const [reloading, setReloading] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const [reloadError, setReloadError] = useState<'reloadFailed' | 'revisionStillStale'>();
  const readRequest = useRef<AbortController | null>(null);
  useEffect(() => () => readRequest.current?.abort(), []);

  const current = draft ?? view;
  const items = current.inherit ? view.defaults : current.items;
  const busy = state.saving || reloading;
  const editable = view.canSave && !busy && status !== 'conflict';
  const reloadMessage = `${labels[reloadError ?? 'reloadFailed']}${draft ? ` ${labels.draftRetained}` : ''}`;
  const update = (patch: Partial<FileIconRulesEditor>) => {
    state.setEditor((currentEditor) =>
      currentEditor === editor ? { ...currentEditor, ...patch } : currentEditor,
    );
  };
  const stage = (items: FileIconRule[]) => {
    update({ draft: { inherit: false, items }, status: undefined });
  };

  async function reload() {
    if (busy || readRequest.current) return false;
    const request = new AbortController();
    readRequest.current = request;
    setReloadError(undefined);
    setReloading(true);
    try {
      const latest = await files.readFileIconRules(request.signal);
      if (request.signal.aborted) return false;
      if (
        latest.canSave &&
        (latest.revision < (editor.conflictRevision ?? view.revision) ||
          (status === 'conflict' && latest.revision === view.revision))
      ) {
        setReloadError('revisionStillStale');
        return false;
      }
      update({ view: latest, draft: undefined, status: undefined, conflictRevision: undefined });
      return true;
    } catch (error) {
      if (request.signal.aborted) return false;
      if (iconRulesReadDenied(error)) {
        state.setEditor((currentEditor) => (currentEditor === editor ? undefined : currentEditor));
        state.refresh();
        return true;
      }
      setReloadError('reloadFailed');
      return false;
    } finally {
      if (readRequest.current === request) readRequest.current = null;
      if (!request.signal.aborted) setReloading(false);
    }
  }

  function requestReload() {
    if (busy) return;
    if (draft) setConfirmReload(true);
    else void reload();
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Action
          variant="secondary"
          onPress={() => setEditing(items.length)}
          disabled={!editable || items.length >= 32}
        >
          {labels.add}
        </Action>
        <Action
          variant="secondary"
          disabled={!editable || current.inherit}
          onPress={() => update({ draft: { inherit: true, items: [] }, status: undefined })}
        >
          {labels.restore}
        </Action>
        <Action disabled={!editable || !draft} onPress={() => void state.save()}>
          {labels.save}
        </Action>
        <Action variant="quiet" disabled={busy} loading={reloading} onPress={requestReload}>
          {status === 'conflict' ? labels.reloadLatest : t('files.refresh')}
        </Action>
      </div>
      <p role="status" className="text-sm text-ink-muted">
        {status === 'saved'
          ? labels.saved
          : draft
            ? labels.changed
            : view.inherit
              ? labels.inherited
              : labels.customized}
      </p>
      {!view.canSave ? <p className="text-sm text-ink-muted">{labels.readonly}</p> : null}
      {status === 'failed' || status === 'conflict' ? (
        <p role="alert" className="text-sm text-danger">
          {labels[status]}
        </p>
      ) : null}
      {reloadError && !confirmReload ? (
        <p role="alert" className="text-sm text-danger">
          {reloadMessage}
        </p>
      ) : null}
      {!items.length ? (
        <p>{labels.empty}</p>
      ) : (
        <ul className="min-w-0 space-y-2" aria-label={labels.title}>
          {items.map((rule, index) => (
            <li key={rule.extensions.join(',')}>
              <Panel className="surface-route-region">
                <div className="flex min-w-0 flex-wrap items-center gap-3 p-3">
                  <FileGlyph kind="file" mediaType="" size="small" rule={rule} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{labels.shapes[rule.shape]}</p>
                    <p className="break-all text-sm text-ink-muted">{rule.extensions.join(', ')}</p>
                    <p className="break-all text-xs text-ink-muted">
                      {rule.imageUrl ?? [rule.light, rule.dark].filter(Boolean).join(' / ')}
                    </p>
                  </div>
                  <Action
                    size="sm"
                    variant="secondary"
                    disabled={!editable}
                    onPress={() => setEditing(index)}
                  >
                    {labels.edit}
                  </Action>
                  <Action
                    size="sm"
                    variant="quiet"
                    disabled={!editable}
                    onPress={() => stage(items.filter((_, position) => position !== index))}
                  >
                    {labels.remove}
                  </Action>
                </div>
              </Panel>
            </li>
          ))}
        </ul>
      )}
      {editing !== undefined ? (
        <RuleEditor
          initial={items[editing]}
          rules={items.filter((_, index) => index !== editing)}
          labels={labels}
          onClose={() => setEditing(undefined)}
          onApply={(rule) => {
            const next = [...items];
            next[editing] = rule;
            stage(next);
            setEditing(undefined);
          }}
        />
      ) : null}
      {confirmReload ? (
        <ConfirmDialog
          isOpen
          triggerLabel={labels.reloadLatest}
          title={labels.reloadTitle}
          description={labels.reloadDescription}
          impact={labels.reloadImpact}
          cancelLabel={t('files.cancel')}
          confirmLabel={labels.reloadLatest}
          failureMessage={reloadMessage}
          onOpenChange={(open) => {
            if (!open) setConfirmReload(false);
          }}
          onConfirm={async () => {
            if (!(await reload())) throw new FilesError('unavailable');
          }}
        />
      ) : null}
    </div>
  );
}

export function FileIconRulesPanel({ state }: { state: FileIconRulesEditorState }) {
  const { locale, t } = useFrontendTranslation();
  const labels = locale.startsWith('zh') ? zh : en;
  return (
    <div className="min-w-0 space-y-4">
      <h2 className="text-lg font-semibold">{labels.title}</h2>
      <p>{labels.description}</p>
      {!state.result ? <p role="status">{t('administration.loading')}</p> : null}
      {state.result && 'error' in state.result ? (
        <>
          <CatalogFailure error={state.result.error} retry={state.refresh} />
          {state.dirty ? <p className="text-sm text-ink-muted">{labels.draftRetained}</p> : null}
        </>
      ) : null}
      {state.result && 'value' in state.result && state.editor ? (
        <RulesEditor editor={state.editor} labels={labels} state={state} />
      ) : null}
    </div>
  );
}
