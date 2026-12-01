'use client';
import { useEffect, useRef, useState } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Action } from '@neocloud/ui-adapter/action';
import { CheckboxField } from '@neocloud/ui-adapter/form-field';
import { PopoverCard } from '@neocloud/ui-adapter/overlays';
import { Tree, type TreeNode } from '@neocloud/ui-adapter/tree';
import { FileGlyph, Settings } from '../../../src/files/icons';
import { useFiles } from '../../../src/files/runtime';
import {
  directoryChildren,
  directoryTreeRoot,
  directoryTreePageSize,
  emptyDirectoryBranch,
  type DirectoryTreeFailure,
  type DirectoryTreeSnapshot,
} from '../../../src/files/directory-tree';
import type { createDirectoryTreeController } from '../stores/directory-tree';

const loadPrefix = 'load-directory:';

export function DirectoryTree({
  snapshot,
  controller,
  currentParent,
  visibleLocation,
  automatic,
  onAutomaticChange,
  onNavigate,
}: {
  snapshot: DirectoryTreeSnapshot;
  controller: ReturnType<typeof createDirectoryTreeController>;
  currentParent: string | undefined;
  visibleLocation: string | undefined;
  automatic: boolean;
  onAutomaticChange: (value: boolean) => void;
  onNavigate: () => void;
}) {
  const { t } = useFrontendTranslation();
  const port = useFiles();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const lastNavigation = useRef<string | undefined>(undefined);
  useEffect(() => {
    lastNavigation.current = undefined;
  }, [currentParent]);
  const errorText = (failure: DirectoryTreeFailure) =>
    failure === 'budget'
      ? t('files.tree.budget')
      : failure === 'conflict'
        ? t('files.tree.changed')
        : t('files.errors.' + failure);
  function nodesFor(parent: string, ancestors: ReadonlySet<string>): TreeNode[] {
    const branch = snapshot.branches.get(parent) ?? emptyDirectoryBranch();
    const nextPage =
      branch.phase === 'failed' || branch.phase === 'loading' ? branch.failedPage : branch.page + 1;
    const operationId = loadPrefix + nextPage + ':' + parent;
    const nodes: TreeNode[] = directoryChildren(snapshot, parent).flatMap((id) => {
      const folder = snapshot.folders.get(id);
      if (
        !folder ||
        ancestors.has(id) ||
        folder.parentId !== (parent === directoryTreeRoot ? '' : parent)
      )
        return [];
      const child = snapshot.branches.get(id) ?? emptyDirectoryBranch();
      const hasChildren =
        child.phase !== 'ready' ||
        directoryChildren(snapshot, id).length > 0 ||
        child.items.length < child.total;
      const description =
        id === visibleLocation && id !== currentParent
          ? t('files.tree.currentInside')
          : branch.items.includes(id)
            ? undefined
            : t('files.tree.path');
      return [
        {
          id,
          label: folder.name,
          leadingIcon: <FileGlyph kind="folder" mediaType="" size="small" />,
          hasChildItems: hasChildren,
          ...(description ? { description } : {}),
          children: snapshot.expanded.has(id) ? nodesFor(id, new Set([...ancestors, id])) : [],
        },
      ];
    });
    if (branch.phase === 'loading')
      nodes.push({ id: operationId, label: t('files.tree.loading'), disabled: true });
    else if (branch.phase === 'failed')
      nodes.push({
        id: operationId,
        label: t('files.tree.failed', { reason: errorText(branch.failure) }),
        description: t('files.tree.retry'),
      });
    else if (branch.phase === 'idle') nodes.push({ id: operationId, label: t('files.tree.load') });
    else if (branch.page * directoryTreePageSize < branch.total)
      nodes.push({
        id: operationId,
        label: t('files.tree.more', { count: branch.items.length, total: branch.total }),
      });
    return nodes;
  }
  function activate(id: string) {
    if (id.startsWith(loadPrefix)) {
      const value = id.slice(loadPrefix.length);
      const split = value.indexOf(':');
      if (split > 0)
        void controller.loadNext(value.slice(split + 1), Number(value.slice(0, split)));
      return;
    }
    if (!snapshot.folders.has(id)) return;
    if (lastNavigation.current === id) return;
    lastNavigation.current = id;
    port.navigate('files', { parent: id });
    onNavigate();
  }
  const nodes = nodesFor(directoryTreeRoot, new Set());
  return (
    <section
      aria-label={t('files.tree.title')}
      className="ms-4 space-y-1 border-s border-border ps-2"
      data-file-directory-tree
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-ink-muted">{t('files.tree.title')}</h3>
        <PopoverCard
          title={t('files.tree.settings')}
          triggerLabel={t('files.tree.settings')}
          triggerIcon={<Settings className="size-icon-sm" aria-hidden="true" />}
          closeLabel={t('files.close')}
          isOpen={settingsOpen}
          onOpenChange={setSettingsOpen}
        >
          <CheckboxField
            label={t('files.tree.automatic')}
            description={t('files.tree.deviceHint')}
            checked={automatic}
            onCheckedChange={onAutomaticChange}
          />
          <Action
            size="sm"
            variant="quiet"
            onPress={() => {
              setSettingsOpen(false);
              void controller.refresh();
            }}
          >
            {t('files.tree.refresh')}
          </Action>
        </PopoverCard>
      </div>
      {snapshot.following ? (
        <p role="status" className="text-xs text-ink-muted">
          {t('files.tree.following')}
        </p>
      ) : null}
      {snapshot.pathFailure ? (
        <div role="alert" className="space-y-2 text-xs text-danger">
          <p>{t('files.tree.failed', { reason: errorText(snapshot.pathFailure) })}</p>
          <Action size="sm" variant="quiet" onPress={controller.retryPath}>
            {t('files.tree.retryPath')}
          </Action>
        </div>
      ) : null}
      <div className="max-h-64 max-w-full overflow-auto">
        {nodes.length ? (
          <Tree
            label={t('files.tree.title')}
            nodes={nodes}
            density="compact"
            selectionMode="single"
            selectionBehavior="replace"
            escapeKeyBehavior="none"
            activationBehavior="press"
            selectedIds={new Set(currentParent ? [currentParent] : [])}
            expandedIds={snapshot.expanded}
            onExpandedChange={controller.expand}
            onAction={activate}
            expandLabel={t('files.tree.expand')}
            collapseLabel={t('files.tree.collapse')}
          />
        ) : (
          <p role="status" className="text-xs text-ink-muted">
            {t('files.tree.empty')}
          </p>
        )}
      </div>
    </section>
  );
}
