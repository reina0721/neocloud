'use client';
import Button from '@mui/material/Button';
import Menu from '@mui/material/Menu';
import MenuList from '@mui/material/MenuList';
import Popper from '@mui/material/Popper';
import Paper from '@mui/material/Paper';
import MenuItem from '@mui/material/MenuItem';
import ListSubheader from '@mui/material/ListSubheader';
import Divider from '@mui/material/Divider';
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
export type MenuAction = Readonly<{
  id: string;
  label: string;
  description?: string;
  icon?: ReactNode;
  disabled?: boolean;
  tone?: 'default' | 'danger';
  selected?: boolean;
}>;

export type MenuChoice = Readonly<{
  id: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  value: string;
  selectedId: string;
  options: readonly MenuAction[];
}>;

export type MenuSubmenu = Readonly<{
  id: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  value?: never;
  selectedId?: never;
  options: readonly MenuAction[];
}>;

export type MenuContextAnchor = Readonly<{
  element: HTMLElement;
  point?: Readonly<{ x: number; y: number }>;
}>;

export type MenuGroup = Readonly<{
  id: string;
  label: string;
  items: readonly (MenuAction | MenuChoice | MenuSubmenu)[];
}>;

export type MenuButtonProps = Readonly<
  {
    label: ReactNode;
    ariaLabel: string;
    menuLabel?: string;
    contextAnchor?: MenuContextAnchor | undefined;
    header?: ReactNode;
    submenuLayout?: 'adjacent' | 'stacked';
    submenuBackLabel?: string;
    defaultOpen?: boolean;
    isOpen?: boolean;
    onOpenChange?: (open: boolean) => void;
    /** Trigger 控件高度：`sm` 用于工具条内与其它 sm 控件同排。 */
    triggerSize?: 'sm' | 'md' | 'lg';
    triggerVariant?: 'standard' | 'primary' | 'icon';
    onAction: (id: string) => void;
    selectedId?: string;
  } & (
    | { items: readonly MenuAction[]; groups?: never }
    | { items?: never; groups: readonly MenuGroup[] }
  )
>;

export function MenuButton({
  label,
  ariaLabel,
  menuLabel = ariaLabel,
  contextAnchor,
  items,
  groups,
  header,
  submenuLayout = 'adjacent',
  submenuBackLabel = menuLabel,
  defaultOpen = false,
  isOpen,
  onOpenChange,
  triggerSize = 'md',
  triggerVariant = 'standard',
  onAction,
  selectedId,
}: MenuButtonProps) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const controlled = isOpen !== undefined;
  const open = controlled ? isOpen : internalOpen;
  const id = useId();
  const submenuId = id + '-submenu';
  const [branch, setBranch] = useState<
    | { id: string; anchor: HTMLElement; layout: 'adjacent' | 'stacked' }
    | { returnTo: string }
    | null
  >(null);
  const rootList = useRef<HTMLUListElement>(null);
  const submenu = branch && 'anchor' in branch ? branch : null;
  const returnTo = branch && 'returnTo' in branch ? branch.returnTo : undefined;
  if (!open && branch) setBranch(null);
  else if (submenu && submenu.layout !== submenuLayout) setBranch({ returnTo: submenu.id });
  const submenuItem = submenu
    ? groups
        ?.flatMap((group) => group.items)
        .find(
          (item): item is MenuChoice | MenuSubmenu => item.id === submenu.id && 'options' in item,
        )
    : undefined;
  const stackedSubmenu = submenu?.layout === 'stacked' ? submenuItem : undefined;
  const adjacentSubmenu = submenu?.layout === 'adjacent' ? submenuItem : undefined;
  const backId = stackedSubmenu ? `${id}-back-${stackedSubmenu.id}` : undefined;
  const focusItemId = backId ?? (returnTo ? `${id}-trigger-${returnTo}` : undefined);

  useLayoutEffect(() => {
    const list = rootList.current;
    if (!open || !focusItemId || !list) return;
    const item = list.ownerDocument.getElementById(focusItemId);
    if (item && list.contains(item)) item.focus();
    else list.focus({ preventScroll: true });
  }, [focusItemId, open]);

  const radio = submenuItem?.selectedId !== undefined;
  const point = contextAnchor?.point;
  const setOpen = (next: boolean) => {
    if (!next) setBranch(null);
    if (!controlled) setInternalOpen(next);
    onOpenChange?.(next);
  };
  const closeSubmenu = () => {
    if (submenu) setBranch({ returnTo: submenu.id });
  };
  const openSubmenu = (item: MenuChoice | MenuSubmenu, element: HTMLElement) => {
    if (!item.disabled) setBranch({ id: item.id, anchor: element, layout: submenuLayout });
  };
  const act = (id: string) => {
    setOpen(false);
    onAction(id);
  };
  const renderAction = (item: MenuAction, selectable = false, selectedId?: string) => {
    const isSelectable = selectable || item.selected !== undefined;
    const isSelected = Boolean(item.selected || (selectable && item.id === selectedId));
    return (
      <MenuItem
        key={item.id}
        disabled={item.disabled}
        onClick={() => act(item.id)}
        role={isSelectable ? 'menuitemradio' : 'menuitem'}
        aria-checked={isSelectable ? isSelected : undefined}
        selected={isSelected}
        className={`ui-option ${item.tone === 'danger' ? 'text-danger' : ''}`}
      >
        {item.icon ? (
          <span aria-hidden="true" className="flex size-icon shrink-0 items-center">
            {item.icon}
          </span>
        ) : null}
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{item.label}</span>
          {item.description ? (
            <span className="mt-0.5 block text-xs text-ink-muted">{item.description}</span>
          ) : null}
        </span>
        {isSelected ? (
          <span aria-hidden="true" className="shrink-0 font-semibold text-brand">
            ✓
          </span>
        ) : null}
      </MenuItem>
    );
  };
  const renderItem = (item: MenuAction | MenuChoice | MenuSubmenu) =>
    'options' in item ? (
      <MenuItem
        key={item.id}
        id={`${id}-trigger-${item.id}`}
        disabled={item.disabled}
        aria-haspopup="menu"
        aria-expanded={submenuItem?.id === item.id}
        aria-controls={adjacentSubmenu?.id === item.id ? submenuId : undefined}
        onClick={(event) => openSubmenu(item, event.currentTarget)}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse' && submenuLayout === 'adjacent')
            openSubmenu(item, event.currentTarget);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight') {
            event.preventDefault();
            openSubmenu(item, event.currentTarget);
          }
        }}
        className="ui-option"
      >
        {item.icon ? (
          <span aria-hidden="true" className="shrink-0">
            {item.icon}
          </span>
        ) : null}
        <span className="min-w-0 grow">{item.label}</span>
        {'value' in item ? (
          <span className="min-w-0 text-xs text-ink-muted">{item.value}</span>
        ) : null}
        <span aria-hidden="true" className="shrink-0">
          ›
        </span>
      </MenuItem>
    ) : (
      renderAction(item)
    );
  const entries = groups
    ? groups.flatMap((group, index) => [
        ...(index ? [<Divider key={group.id + '-divider'} />] : []),
        <ListSubheader
          key={group.id + '-header'}
          component="div"
          disableSticky
          className="px-3 py-1.5 text-xs font-semibold leading-5 text-ink-muted"
        >
          {index === 0 && header ? (
            <div className="mb-2 border-b border-border pb-2.5">{header}</div>
          ) : null}
          <span>{group.label}</span>
        </ListSubheader>,
        ...group.items.map(renderItem),
      ])
    : (items ?? []).map((item) => renderAction(item, selectedId !== undefined, selectedId));
  const submenuEntries = submenuItem?.options.map((item) =>
    renderAction(item, radio, submenuItem.selectedId),
  );
  return (
    <>
      <Button
        ref={setAnchor}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        variant={
          triggerVariant === 'primary'
            ? 'contained'
            : triggerVariant === 'icon'
              ? 'text'
              : 'outlined'
        }
        className={`ui-overlay-trigger ${triggerVariant === 'primary' ? 'ui-overlay-trigger-primary' : ''} ${triggerSize === 'sm' ? 'min-h-control-sm' : triggerSize === 'lg' ? 'ui-icon-action-lg h-control-lg min-h-control-lg' : ''} ${triggerVariant === 'icon' ? `${triggerSize === 'lg' ? 'size-control-lg min-w-control-lg' : 'size-control-sm min-w-control-sm'} border-0 bg-transparent px-0` : ''}`}
      >
        {label}
      </Button>
      <Menu
        id={id}
        disableEnforceFocus={Boolean(adjacentSubmenu)}
        open={Boolean(open && (contextAnchor || anchor))}
        anchorEl={contextAnchor?.element ?? anchor}
        anchorReference={point ? 'anchorPosition' : 'anchorEl'}
        anchorPosition={point ? { left: point.x, top: point.y } : undefined}
        onClose={(_, reason) => {
          if (reason === 'escapeKeyDown' && submenuItem) closeSubmenu();
          else setOpen(false);
        }}
        slotProps={{
          paper: {
            className: `ui-overlay-surface ui-menu-surface ui-menu-button-surface ${groups ? 'ui-menu-surface-grouped' : ''}`,
            role: 'region',
            'aria-label': stackedSubmenu?.label ?? menuLabel,
            tabIndex: 0,
          },
          list: {
            ref: rootList,
            'aria-label': stackedSubmenu?.label ?? menuLabel,
            onKeyDown: (event: KeyboardEvent<HTMLUListElement>) => {
              if (stackedSubmenu && event.key === 'ArrowLeft') {
                event.preventDefault();
                event.stopPropagation();
                closeSubmenu();
              }
            },
          },
        }}
      >
        {stackedSubmenu
          ? [
              <MenuItem key="submenu-back" id={backId} className="ui-option" onClick={closeSubmenu}>
                <span aria-hidden="true" className="shrink-0">
                  ‹
                </span>
                <span className="min-w-0 flex-1">{submenuBackLabel}</span>
              </MenuItem>,
              <ListSubheader
                key="submenu-title"
                component="div"
                disableSticky
                className="px-3 py-1.5 text-xs font-semibold leading-5 text-ink-muted"
              >
                {stackedSubmenu.label}
              </ListSubheader>,
              ...(submenuEntries ?? []),
            ]
          : entries}
      </Menu>
      <Popper
        open={Boolean(open && adjacentSubmenu)}
        anchorEl={submenu?.anchor}
        placement="right-start"
        sx={{ zIndex: (theme) => theme.zIndex.modal + 1 }}
      >
        <Paper className="ui-overlay-surface ui-menu-surface ui-menu-button-surface ui-menu-button-adjacent">
          <MenuList
            key={adjacentSubmenu?.id}
            id={submenuId}
            autoFocusItem
            aria-label={adjacentSubmenu?.label}
            onKeyDown={(event) => {
              if (event.key === 'Escape' || event.key === 'ArrowLeft') {
                event.preventDefault();
                event.stopPropagation();
                closeSubmenu();
              } else if (event.key === 'Tab') {
                event.preventDefault();
                setOpen(false);
              }
            }}
          >
            {submenuEntries}
          </MenuList>
        </Paper>
      </Popper>
    </>
  );
}
