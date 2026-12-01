'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { CheckboxField } from '@neocloud/ui-adapter/form-field';
import { DialogSurface } from '@neocloud/ui-adapter/overlays';
import { useFeedback } from '@neocloud/ui-adapter/feedback-context';
import { IdentityError, type DirectoryRole } from '@neocloud/surface/identity/runtime';
import { useRequiredAdministration } from '../../../src/administration/context';
import type { AdministrationPort, Permission } from '../../../src/administration/model';
import { RemoteRegion, useRemote } from '../../../src/administration/resource-state';
import { IdentityMutationError } from '../../../src/identity/query-state';

type PermissionSnapshot = Readonly<{
  catalog: readonly Permission[];
  grants: Awaited<ReturnType<AdministrationPort['rolePermissions']>>;
}>;

function PermissionSummary({ permissionKeys }: Readonly<{ permissionKeys: readonly string[] }>) {
  const { t } = useFrontendTranslation();
  return (
    <>
      {permissionKeys.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('roles.noPermissions')}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {permissionKeys.map((key) => (
            <li key={key} className="break-all rounded-control bg-surface-muted px-2 py-1">
              <code className="text-xs text-ink-muted">{key}</code>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function RolePermissionContent({
  initial,
  read,
  refresh,
  onSaved,
}: Readonly<{
  initial: PermissionSnapshot;
  read: () => Promise<PermissionSnapshot>;
  refresh: () => void;
  onSaved: () => void;
}>) {
  const port = useRequiredAdministration();
  const { t } = useFrontendTranslation();
  const { notify } = useFeedback();
  const [open, setOpen] = useState(false);
  const [latest, setLatest] = useState(initial);
  const [keys, setKeys] = useState(initial.grants.permissionKeys);
  const [failure, setFailure] = useState<IdentityError | null>(null);
  const [saving, setSaving] = useState(false);
  const [reloadFailure, setReloadFailure] = useState<IdentityError | null>(null);
  const [reloading, setReloading] = useState(false);
  const [reloaded, setReloaded] = useState(false);
  const reloadRequest = useRef<AbortController | null>(null);
  const { grants, catalog } = latest;
  const stale = failure?.code === 'conflict';
  const dirty =
    keys.length !== grants.permissionKeys.length ||
    keys.some((key) => !grants.permissionKeys.includes(key));

  useEffect(
    () => () => {
      reloadRequest.current?.abort();
      reloadRequest.current = null;
    },
    [],
  );

  function close() {
    reloadRequest.current?.abort();
    reloadRequest.current = null;
    setOpen(false);
    setKeys(grants.permissionKeys);
    if (!stale) setFailure(null);
    setReloadFailure(null);
    setReloading(false);
    setReloaded(false);
  }

  async function reloadDraft() {
    if (!stale || reloadRequest.current) return;
    const controller = new AbortController();
    reloadRequest.current = controller;
    setReloadFailure(null);
    setReloading(true);
    try {
      const next = await read();
      if (controller.signal.aborted) return;
      if (next.grants.roleId !== grants.roleId || next.grants.roleVersion <= grants.roleVersion)
        throw new IdentityError('protocol');
      setLatest(next);
      setKeys(next.grants.permissionKeys);
      setFailure(null);
      setReloaded(true);
    } catch (error) {
      if (!controller.signal.aborted)
        setReloadFailure(error instanceof IdentityError ? error : new IdentityError('unavailable'));
    } finally {
      if (reloadRequest.current === controller) {
        reloadRequest.current = null;
        setReloading(false);
      }
    }
  }

  async function save() {
    if (stale || reloadRequest.current || !dirty) throw failure ?? new IdentityError('unavailable');
    setSaving(true);
    setFailure(null);
    setReloaded(false);
    try {
      await port.replaceRolePermissions({ ...grants, permissionKeys: keys });
      notify({ title: t('roles.permissionsSaved'), tone: 'success' });
      refresh();
      onSaved();
    } catch (error) {
      const issue = error instanceof IdentityError ? error : new IdentityError('unavailable');
      setFailure(issue);
      throw issue;
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PermissionSummary permissionKeys={grants.permissionKeys} />
      <div>
        <Action variant="secondary" onPress={() => setOpen(true)}>
          {t('roles.editPermissions')}
        </Action>
        <DialogSurface
          triggerLabel={t('roles.editPermissions')}
          title={t('roles.editPermissions')}
          description={t('roles.nativeImpact')}
          cancelLabel={t('identityProduct.cancel')}
          confirmLabel={t('identityProduct.save')}
          confirmDisabled={!dirty || stale || reloading}
          isOpen={open}
          onOpenChange={(next) => {
            if (!next) close();
          }}
          onConfirm={save}
        >
          <IdentityMutationError
            error={failure}
            recovery={
              stale ? (
                <>
                  {reloadFailure ? (
                    <p>
                      {t('roles.reloadFailed', {
                        error: t('identityProduct.errors.' + reloadFailure.code),
                      })}
                    </p>
                  ) : null}
                  <Action
                    variant="secondary"
                    size="sm"
                    disabled={reloading}
                    loading={reloading}
                    onPress={() => void reloadDraft()}
                  >
                    {t('roles.replaceDraft')}
                  </Action>
                </>
              ) : null
            }
          />
          {reloaded ? (
            <p role="status" className="text-sm text-ink-muted">
              {t('roles.draftReplaced')}
            </p>
          ) : null}
          <div className="grid gap-2 sm:grid-cols-2">
            {catalog.map((permission) => (
              <CheckboxField
                key={permission.key}
                label={permission.key}
                checked={keys.includes(permission.key)}
                disabled={saving || reloading}
                onCheckedChange={(checked) =>
                  setKeys((prior) =>
                    checked
                      ? [...prior, permission.key]
                      : prior.filter((key) => key !== permission.key),
                  )
                }
              />
            ))}
          </div>
        </DialogSurface>
      </div>
    </>
  );
}

export function RolePermissionsPanel({
  role,
  editable,
  onSaved,
}: Readonly<{ role: DirectoryRole; editable: boolean; onSaved: () => void }>) {
  const port = useRequiredAdministration();
  const read = useCallback(async () => {
    const [grants, catalog] = await Promise.all([
      port.rolePermissions(role.id),
      editable ? port.permissions() : [],
    ]);
    return { grants, catalog };
  }, [port, role.id, editable]);
  const state = useRemote(read);
  return (
    <RemoteRegion {...state}>
      {state.value ? (
        editable ? (
          <RolePermissionContent
            key={state.value.grants.roleVersion}
            initial={state.value}
            read={read}
            refresh={state.reload}
            onSaved={onSaved}
          />
        ) : (
          <PermissionSummary permissionKeys={state.value.grants.permissionKeys} />
        )
      ) : null}
    </RemoteRegion>
  );
}
