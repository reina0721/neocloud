'use client';
import { useEffect, useRef, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { CheckboxField, TextField, SelectField } from '@neocloud/ui-adapter/form-field';
import { DialogSurface } from '@neocloud/ui-adapter/overlays';
import { OwnFolderPicker } from './own-folder-picker';
import { useConnections } from '../../../src/files/runtime';
import { FilesError, type FileListing } from '../../../src/files/model';
import type {
  ConnectionIssued,
  ConnectionListing,
  FileConnection,
} from '../../../src/files/connections';

const ageUnits = [
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
] as const;

function ageLabel(seconds: number, locale: string) {
  const [unit, divisor] = ageUnits.find(([, size]) => seconds % size === 0) ?? ageUnits[3];
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit,
    unitDisplay: 'long',
    maximumFractionDigits: 9,
  }).format(seconds / divisor);
}

export function CreateConnectionDialog({
  policy,
  onClose,
  onIssued,
}: Readonly<{
  policy: ConnectionListing;
  onClose(): void;
  onIssued(value: ConnectionIssued): void;
}>) {
  const port = useConnections();
  const { t, locale } = useFrontendTranslation();
  const [name, setName] = useState('');
  const [parent, setParent] = useState('');
  const [readOnly, setReadOnly] = useState(false);
  const [block, setBlock] = useState(true);
  const [age, setAge] = useState('default');
  const [directory, setDirectory] = useState<FileListing>();
  const [failure, setFailure] = useState('');
  const { defaultAgeSeconds, maxAgeSeconds } = policy.expiryPolicy ?? policy;
  const ages = [
    {
      value: 'default',
      label: t('files.connections.defaultAge', { duration: ageLabel(defaultAgeSeconds, locale) }),
    },
    ...[24, 168]
      .filter((hours) => hours * 3600 <= policy.maxAgeSeconds)
      .map((hours) => ({
        value: hours + 'h',
        label: t('files.connections.days', { count: hours / 24 }),
      })),
    {
      value: 'maximum',
      label: t('files.connections.maximumAge', { duration: ageLabel(maxAgeSeconds, locale) }),
    },
  ];
  const ageAvailable = ages.some((option) => option.value === age);
  return (
    <DialogSurface
      triggerLabel={t('files.connections.create')}
      title={t('files.connections.create')}
      description={t('files.connections.createHint')}
      cancelLabel={t('files.cancel')}
      confirmLabel={t('files.create')}
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      confirmDisabled={!name.trim() || !directory || !ageAvailable}
      failureMessage={failure}
      onConfirm={async () => {
        try {
          if (!ageAvailable) throw new FilesError('invalid');
          const issued = await port.create({
            name,
            rootId: parent,
            readOnly,
            blockSystemFiles: block,
            ...(age === 'default' ? {} : { expiresAfter: age }),
          });
          onIssued(issued);
        } catch (error) {
          setFailure(t(`files.errors.${error instanceof FilesError ? error.code : 'unavailable'}`));
          throw error;
        }
      }}
    >
      <div className="space-y-5">
        <TextField
          label={t('files.connections.name')}
          value={name}
          onChange={(event) => setName(event.target.value)}
          autoComplete="off"
        />
        <OwnFolderPicker
          purpose="access"
          value={parent}
          onChange={(next) => {
            setParent(next);
            setFailure('');
          }}
          onListing={setDirectory}
        />
        <CheckboxField
          label={t('files.connections.readOnly')}
          checked={readOnly}
          onCheckedChange={setReadOnly}
        />
        <CheckboxField
          label={t('files.connections.blockSystem')}
          checked={block}
          onCheckedChange={setBlock}
        />
        <SelectField
          label={t('files.connections.age')}
          value={ageAvailable ? age : ''}
          options={ages}
          onValueChange={setAge}
        />
        <p className="text-sm text-ink-muted">{t('files.connections.proxyHint')}</p>
      </div>
    </DialogSurface>
  );
}

export type ConnectionAction = 'rename' | 'policy' | 'disable' | 'enable' | 'revoke' | 'rotate';
export function ChangeConnectionDialog({
  connection,
  action,
  onClose,
  onChanged,
  onIssued,
}: Readonly<{
  connection: FileConnection;
  action: ConnectionAction;
  onClose(): void;
  onChanged(): void;
  onIssued(value: ConnectionIssued): void;
}>) {
  const port = useConnections(),
    { t } = useFrontendTranslation();
  const [current, setCurrent] = useState(connection),
    [name, setName] = useState(connection.name);
  const [readOnly, setReadOnly] = useState(connection.readOnly),
    [block, setBlock] = useState(connection.blockSystemFiles);
  const [failure, setFailure] = useState(''),
    [reloaded, setReloaded] = useState(false),
    [operation, setOperation] = useState<'reading' | 'saving'>();
  const active = useRef<AbortController | symbol>(null);
  useEffect(
    () => () => {
      if (active.current instanceof AbortController) active.current.abort();
      active.current = null;
    },
    [port],
  );
  const editing = action === 'rename' || action === 'policy';
  const policyChange = {
    ...(readOnly === current.readOnly ? {} : { readOnly }),
    ...(block === current.blockSystemFiles ? {} : { blockSystemFiles: block }),
  };
  const draftUnchanged =
    action === 'rename'
      ? !name.trim() || name.trim() === current.name
      : action === 'policy' && Object.keys(policyChange).length === 0;
  const actionUnavailable =
    current.status === 'revoked' ||
    (action === 'rotate' && current.status === 'expired') ||
    (action === 'enable' && current.status !== 'disabled') ||
    (action === 'disable' && current.status === 'disabled');
  const errorText = (error: unknown) =>
    t(`files.errors.${error instanceof FilesError ? error.code : 'unavailable'}`);

  const readLatest = async () => {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    setOperation('reading');
    try {
      const latest = await port.read(current, request.signal);
      if (active.current !== request) return;
      setCurrent(latest);
      setName(latest.name);
      setReadOnly(latest.readOnly);
      setBlock(latest.blockSystemFiles);
      setFailure('');
      setReloaded(true);
    } catch (error) {
      if (active.current === request) setFailure(errorText(error));
    } finally {
      if (active.current === request) {
        active.current = null;
        setOperation(undefined);
      }
    }
  };

  const confirm = async () => {
    if (active.current || actionUnavailable || draftUnchanged) throw new FilesError('canceled');
    const request = Symbol();
    active.current = request;
    setOperation('saving');
    setFailure('');
    try {
      if (action === 'rename') await port.update(current, { name });
      else if (action === 'policy') await port.update(current, policyChange);
      else if (action === 'rotate') {
        const issued = await port.rotate(current);
        if (active.current === request) onIssued(issued);
      } else {
        await port.setState(
          current,
          action === 'enable' ? 'active' : action === 'disable' ? 'disabled' : 'revoked',
        );
      }
      if (active.current === request) onChanged();
    } catch (error) {
      if (active.current === request) setFailure(errorText(error));
      throw error;
    } finally {
      if (active.current === request) {
        active.current = null;
        setOperation(undefined);
      }
    }
  };

  return (
    <DialogSurface
      triggerLabel={t(`files.connections.actions.${action}`)}
      title={t(`files.connections.actions.${action}`)}
      description={t(`files.connections.actionHints.${action}`)}
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      cancelLabel={t('files.cancel')}
      confirmLabel={t('files.confirm')}
      confirmDisabled={Boolean(operation) || actionUnavailable || draftUnchanged}
      onConfirm={confirm}
    >
      <div className="space-y-4">
        <p className="break-words font-semibold">{current.name}</p>
        {action === 'rename' ? (
          <TextField
            label={t('files.connections.name')}
            disabled={Boolean(operation) || actionUnavailable}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        ) : null}
        {action === 'policy' ? (
          <>
            <CheckboxField
              label={t('files.connections.readOnly')}
              checked={readOnly}
              disabled={Boolean(operation) || actionUnavailable}
              onCheckedChange={setReadOnly}
            />
            <CheckboxField
              label={t('files.connections.blockSystem')}
              checked={block}
              disabled={Boolean(operation) || actionUnavailable}
              onCheckedChange={setBlock}
            />
          </>
        ) : null}
        {failure ? (
          <>
            <p role="alert" className="text-danger">
              {failure}
            </p>
            <Action
              variant="secondary"
              disabled={Boolean(operation)}
              loading={operation === 'reading'}
              onPress={() => void readLatest()}
            >
              {t(editing ? 'files.connections.replaceDraft' : 'files.connections.readLatest')}
            </Action>
          </>
        ) : null}
        {reloaded ? (
          <div role="status" className="space-y-1 text-sm text-ink-muted">
            <p>{t(editing ? 'files.connections.draftReplaced' : 'files.connections.latestRead')}</p>
            <p>{t(`files.connections.status.${current.status}`)}</p>
            {actionUnavailable ? <p>{t('files.connections.actionUnavailable')}</p> : null}
          </div>
        ) : null}
      </div>
    </DialogSurface>
  );
}

export function IssuedConnectionDialog({
  value,
  onClose,
}: Readonly<{ value: ConnectionIssued; onClose(): void }>) {
  const port = useConnections(),
    { t } = useFrontendTranslation(),
    [notice, setNotice] = useState('');
  function copy(action: () => Promise<void>) {
    setNotice('');
    void action()
      .then(() => setNotice(t('files.connections.copied')))
      .catch((error: unknown) => {
        const code = error instanceof FilesError ? error.code : 'unavailable';
        setNotice(
          t(
            code === 'clipboard-unavailable'
              ? 'files.connections.copyManually'
              : `files.errors.${code}`,
          ),
        );
      });
  }
  return (
    <DialogSurface
      triggerLabel={t('files.connections.credentials')}
      title={t('files.connections.credentials')}
      description={t('files.connections.oneTime')}
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      cancelLabel={t('files.close')}
    >
      <dl className="space-y-5">
        {[
          {
            label: t('files.connections.endpoint'),
            text: port.endpoint(value),
            action: () => port.copyEndpoint(value),
          },
          {
            label: t('files.connections.username'),
            text: value.id,
            action: () => port.copyUsername(value),
          },
          {
            label: t('files.connections.password'),
            text: value.password,
            action: () => port.copyPassword(value),
          },
        ].map((field) => (
          <div key={field.label}>
            <dt className="mb-1 font-semibold">{field.label}</dt>
            <dd className="space-y-2">
              <code className="block select-all break-all rounded-control bg-surface-muted p-3">
                {field.text}
              </code>
              <Action variant="secondary" onPress={() => copy(field.action)}>
                {t('files.connections.copyField', { field: field.label })}
              </Action>
            </dd>
          </div>
        ))}
      </dl>
      {notice ? (
        <p role="status" className="mt-4">
          {notice}
        </p>
      ) : null}
    </DialogSurface>
  );
}
