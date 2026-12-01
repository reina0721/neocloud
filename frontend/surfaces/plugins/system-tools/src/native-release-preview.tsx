'use client';

import { useCallback, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { RuntimeReadError, type RuntimePort } from '../../../src/administration/runtime-model';
import { formatFileBytes } from '../../../src/files/format';
import { useCatalogRequest } from './use-catalog-request';

export function NativeReleasePreview({
  tag,
  lookup,
  disabled,
}: Readonly<{ tag: string; lookup: RuntimePort['nativeReleasePreview']; disabled: boolean }>) {
  const { t } = useFrontendTranslation();
  const [requested, setRequested] = useState(false);
  const readTag = useCallback((signal: AbortSignal) => lookup(tag, signal), [lookup, tag]);
  const enabled = requested && !disabled;
  const { result, refresh } = useCatalogRequest(readTag, enabled);
  const pending = enabled && !result;
  const release = result && 'value' in result ? result.value : null;
  const error = result && 'error' in result ? result.error : null;
  const errorCode = error instanceof RuntimeReadError ? error.code : 'unavailable';
  return (
    <div className="space-y-2">
      <Action
        variant="secondary"
        size="sm"
        disabled={disabled}
        loading={pending}
        onPress={() => (requested ? refresh() : setRequested(true))}
      >
        {t('systemUpdate.native.preview.check')}
      </Action>
      {pending ? <p role="status">{t('systemUpdate.native.preview.loading')}</p> : null}
      {result && 'error' in result ? (
        <p role="status" className="text-ink-muted">
          {t(`systemUpdate.native.preview.errors.${errorCode}`, {
            defaultValue: t('systemUpdate.native.preview.errors.unavailable'),
          })}
        </p>
      ) : null}
      {release ? (
        <div className="space-y-1">
          <p>
            <a
              className="font-medium text-brand underline"
              href={release.releaseUrl}
              target="_blank"
              rel="noreferrer"
            >
              {release.version}
            </a>
            {' · '}
            {t(
              release.prerelease
                ? 'systemUpdate.native.preview.prerelease'
                : 'systemUpdate.native.preview.stable',
            )}
          </p>
          {release.archiveSizeBytes !== null ? (
            <p className="break-all text-ink-muted">
              {release.archiveName} · {formatFileBytes(release.archiveSizeBytes)}
            </p>
          ) : null}
          {release.missing.length ? (
            <>
              <p role="status">{t('systemUpdate.native.preview.missing')}</p>
              <ul className="list-disc break-all ps-5 text-ink-muted">
                {release.missing.map((asset) => (
                  <li key={asset}>{asset}</li>
                ))}
              </ul>
            </>
          ) : (
            <p role="status">{t('systemUpdate.native.preview.available')}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
