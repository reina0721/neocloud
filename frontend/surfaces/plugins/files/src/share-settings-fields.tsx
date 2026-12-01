'use client';
import { resolveShareExpiry, shareExpiryPresetHours, type ShareExpiryDraft } from './share-expiry';
import type { useShareExpiryPolicy } from './use-share-expiry-policy';
import { wallTimeInstant } from '@neocloud/i18n/temporal';
import { useFileTime } from './use-file-time';
import { useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { CheckboxField, SelectField, TextField } from '@neocloud/ui-adapter/form-field';
import { DatePickerField } from '@neocloud/ui-adapter/date-picker-field';
import {
  readOnlySharePermissions,
  uploadOnlySharePermissions,
  editorSharePermissions,
  sharePermissionPreset,
  sharePermissionsValid,
  type SharePermissions,
} from '../../../src/files/sharing';
import { FilesError } from '../../../src/files/model';

export function SharePermissionFields({
  value,
  onChange,
  rootKind = 'folder',
  policyScope = 'share-root',
}: Readonly<{
  value: SharePermissions;
  onChange(value: SharePermissions): void;
  rootKind?: 'file' | 'folder' | 'shortcut' | 'unavailable';
  policyScope?: 'share-root' | 'entry';
}>) {
  const { t } = useFrontendTranslation();
  const [custom, setCustom] = useState(false);
  let inferredPreset = sharePermissionPreset(value);
  // 同为“可编辑”，分享根文件与目录子项的能力不同，不能用宽泛说明覆盖具体策略。
  if (rootKind === 'folder' && inferredPreset === 'editor' && !Object.values(value).every(Boolean))
    inferredPreset = 'custom';
  if (rootKind === 'file' && policyScope === 'entry') {
    const itemEditor = (Object.keys(editorSharePermissions) as (keyof SharePermissions)[]).every(
      (key) =>
        value[key] === (key === 'create' || key === 'upload' ? false : editorSharePermissions[key]),
    );
    if (itemEditor) inferredPreset = 'editor';
    else if (inferredPreset === 'editor') inferredPreset = 'custom';
  }
  const preset = custom ? 'custom' : inferredPreset;
  const permissionHint =
    preset === 'editor' && rootKind === 'file'
      ? policyScope === 'entry'
        ? 'editorItem'
        : 'editorFile'
      : preset;
  const names: readonly (keyof SharePermissions)[] =
    rootKind === 'file' && policyScope === 'entry'
      ? ['browse', 'preview', 'download', 'modify', 'rename', 'move', 'copy', 'delete']
      : rootKind !== 'folder'
        ? ['preview', 'download', 'modify']
        : [
            'browse',
            'preview',
            'download',
            'create',
            'upload',
            'modify',
            'rename',
            'move',
            'copy',
            'delete',
          ];
  return (
    <section className="space-y-3" aria-label={t('files.collaboration.permissions')}>
      <SelectField
        label={t('files.collaboration.permissions')}
        value={preset}
        options={[
          { value: 'read-only', label: t('files.collaboration.presets.read-only') },
          ...(rootKind === 'folder'
            ? [{ value: 'upload-only', label: t('files.collaboration.presets.upload-only') }]
            : []),
          { value: 'editor', label: t('files.collaboration.presets.editor') },
          { value: 'custom', label: t('files.collaboration.presets.custom') },
        ]}
        onValueChange={(next) => {
          setCustom(next === 'custom');
          if (next === 'read-only') onChange({ ...readOnlySharePermissions });
          else if (next === 'upload-only') onChange({ ...uploadOnlySharePermissions });
          else if (next === 'editor')
            onChange(
              rootKind === 'file'
                ? policyScope === 'entry'
                  ? { ...editorSharePermissions, create: false, upload: false }
                  : { ...readOnlySharePermissions, modify: true }
                : { ...editorSharePermissions },
            );
          else if (preset !== 'custom') onChange({ ...value });
        }}
      />
      <p className="text-sm text-ink-muted">
        {t(`files.collaboration.permissionHints.${permissionHint}`)}
      </p>
      {preset === 'custom' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {names.map((name) => (
            <div key={name} className="w-fit">
              <CheckboxField
                label={t(`files.collaboration.rights.${name}`)}
                checked={value[name]}
                onCheckedChange={(checked) => onChange({ ...value, [name]: checked })}
              />
            </div>
          ))}
        </div>
      ) : null}
      {value.preview && !value.download ? (
        <p className="text-xs text-ink-muted">{t('files.collaboration.permissionHint')}</p>
      ) : null}
      {!sharePermissionsValid(value) ? (
        <p role="alert" className="text-sm text-danger">
          {t('files.collaboration.invalidPermissions')}
        </p>
      ) : null}
    </section>
  );
}

export function ShareExpiryFields({
  value,
  onChange,
  current,
  policy,
}: Readonly<{
  value: ShareExpiryDraft;
  onChange(value: ShareExpiryDraft): void;
  current?: string;
  policy: ReturnType<typeof useShareExpiryPolicy>;
}>) {
  const { t, locale } = useFrontendTranslation();
  const time = useFileTime();
  const resolved = resolveShareExpiry(value, current);
  const absolute = resolved.ok ? resolved.value?.expiresAt : undefined;
  const ambiguity = value.mode === 'custom' ? wallTimeInstant(value, 'reject') : undefined;
  const maxAge = policy.maxAgeSeconds;
  const options = [
    current
      ? { value: 'keep', label: t('files.collaboration.keepExpiry') }
      : { value: 'default', label: t('files.defaultShareValidity') },
  ];
  let maximumLabel;
  if (maxAge !== undefined) {
    const presets = shareExpiryPresetHours.filter((hours) => hours * 3600 <= maxAge);
    options.push(
      ...presets.map((hours) => ({
        value: String(hours),
        label: t('files.validityHours', { count: hours }),
      })),
    );
    const duration =
      maxAge % 3600 === 0
        ? t('files.validityHours', { count: maxAge / 3600 })
        : maxAge % 60 === 0
          ? t('files.collaboration.expiryMinutes', { count: maxAge / 60 })
          : t('files.collaboration.expirySeconds', {
              value: new Intl.NumberFormat(locale, { maximumFractionDigits: 9 }).format(maxAge),
            });
    maximumLabel = t('files.collaboration.expiryMaximum', { duration });
    if (value.mode === 'maximum' || !presets.some((hours) => hours * 3600 === maxAge))
      options.push({ value: 'maximum', label: maximumLabel });
    options.push({ value: 'custom', label: t('files.collaboration.customExpiry') });
  }
  return (
    <section className="space-y-3">
      <SelectField
        label={t('files.shareValidity')}
        value={options.some((option) => option.value === value.mode) ? value.mode : ''}
        options={options}
        placeholder={t('files.shareValidity')}
        onValueChange={(mode) => onChange({ ...value, mode: mode as ShareExpiryDraft['mode'] })}
      />
      {policy.current?.state === 'failed' ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            {t('files.collaboration.expiryPolicyUnavailable', {
              reason: t(
                `files.errors.${policy.current.error instanceof FilesError ? policy.current.error.code : 'unavailable'}`,
                { defaultValue: t('files.errors.unavailable') },
              ),
            })}
          </p>
          <Action variant="secondary" size="sm" onPress={policy.retry}>
            {t('files.retry')}
          </Action>
        </div>
      ) : !policy.current ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('files.collaboration.expiryPolicyLoading')}
        </p>
      ) : null}
      {value.mode === 'custom' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <DatePickerField
            label={t('files.collaboration.expiryDay')}
            calendarLabel={t('files.collaboration.expiryCalendar')}
            value={value.day || null}
            onValueChange={(day) => onChange({ ...value, day: day ?? '', occurrence: 'reject' })}
          />
          <TextField
            label={t('files.collaboration.expiryClock')}
            hint={t('files.collaboration.expiryClockHint')}
            value={value.clock}
            onChange={(event) =>
              onChange({ ...value, clock: event.target.value, occurrence: 'reject' })
            }
          />
        </div>
      ) : null}
      {value.mode === 'custom' ? (
        <>
          <p className="text-xs text-ink-muted">
            {t('files.time.inputZone', { zone: value.timeZone })}
          </p>
          {maximumLabel ? <p className="text-xs text-ink-muted">{maximumLabel}</p> : null}
          {ambiguity && !ambiguity.ok && ambiguity.code === 'overlap' ? (
            <SelectField
              label={t('files.time.occurrence')}
              value={value.occurrence}
              options={[
                { value: 'reject', label: t('files.time.chooseOccurrence') },
                { value: 'earlier', label: t('files.time.earlier', { value: ambiguity.earlier }) },
                { value: 'later', label: t('files.time.later', { value: ambiguity.later }) },
              ]}
              onValueChange={(occurrence) => {
                if (occurrence === 'reject' || occurrence === 'earlier' || occurrence === 'later')
                  onChange({ ...value, occurrence });
              }}
            />
          ) : null}
          {!resolved.ok ? (
            <p role="alert" className="text-sm text-danger">
              {t('files.time.' + resolved.code)}
            </p>
          ) : absolute ? (
            <p role="status" className="break-words text-xs text-ink-muted">
              {t('files.time.preview', {
                value: time.full(absolute),
                instant: absolute,
              })}
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
