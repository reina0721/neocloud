import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TextField } from '@neocloud/ui-adapter/form-field';
import { MenuButton } from '@neocloud/ui-adapter/menu-button';
import { OverlayTriggerAction } from '@neocloud/ui-adapter/overlay-trigger';
import { DialogSurface, type DialogSurfaceProps } from '@neocloud/ui-adapter/overlays';

describe('OverlayTriggerAction语义', () => {
  it('非受控菜单仍通知打开和关闭，按需读取菜单内容的业务可以订阅', () => {
    const changed = vi.fn();
    const action = vi.fn();
    render(
      <MenuButton
        label="新建"
        ariaLabel="新建"
        items={[{ id: 'folder', label: '文件夹' }]}
        onAction={action}
        onOpenChange={changed}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '新建' }));
    expect(changed).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole('menuitem', { name: '文件夹' }));
    expect(changed).toHaveBeenLastCalledWith(false);
    expect(action).toHaveBeenCalledWith('folder');
  });
  it('默认触发器保留名称与一次点击动作', () => {
    const pressed = vi.fn();
    render(<OverlayTriggerAction onPress={pressed}>打开</OverlayTriggerAction>);
    const button = screen.getByRole('button', { name: '打开' });
    expect(button).toHaveAttribute('type', 'button');
    fireEvent.click(button);
    expect(pressed).toHaveBeenCalledOnce();
  });
  it('危险触发器仍使用相同语义契约', () => {
    const pressed = vi.fn();
    render(
      <OverlayTriggerAction tone="danger" onPress={pressed}>
        删除
      </OverlayTriggerAction>,
    );
    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    expect(pressed).toHaveBeenCalledOnce();
  });
  it('禁用的触发器不能执行动作', () => {
    const pressed = vi.fn();
    render(
      <OverlayTriggerAction disabled onPress={pressed}>
        触发
      </OverlayTriggerAction>,
    );
    const button = screen.getByRole('button', { name: '触发' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(pressed).not.toHaveBeenCalled();
  });
});

describe('DialogSurface 键盘关闭', () => {
  function KeyboardDialog(props: Pick<DialogSurfaceProps, 'busy' | 'onKeyDown'>) {
    return (
      <DialogSurface
        triggerLabel="打开"
        title="编辑名称"
        description="设置显示名称"
        cancelLabel="取消"
        {...props}
      >
        <TextField label="名称" />
      </DialogSurface>
    );
  }

  function openDialog() {
    const trigger = screen.getByRole('button', { name: '打开' });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: '编辑名称' });
    const field = screen.getByRole('textbox', { name: '名称' });
    field.focus();
    return { trigger, dialog, field };
  }

  async function expectClosed(dialog: HTMLElement, trigger: HTMLElement) {
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  }

  it('未提供键盘回调时 Escape 关闭并恢复触发器焦点', async () => {
    render(<KeyboardDialog />);
    const { trigger, dialog, field } = openDialog();
    fireEvent.keyDown(field, { key: 'Escape' });
    await expectClosed(dialog, trigger);
  });

  it('自定义键盘回调收到事件，Escape 仍关闭并回焦', async () => {
    const keys: string[] = [];
    render(<KeyboardDialog onKeyDown={(event) => keys.push(event.key)} />);
    const { trigger, dialog, field } = openDialog();
    fireEvent.keyDown(field, { key: 'ArrowRight' });
    expect(keys).toEqual(['ArrowRight']);
    expect(dialog).toBeVisible();
    fireEvent.keyDown(field, { key: 'Escape' });
    await expectClosed(dialog, trigger);
    expect(keys).toEqual(['ArrowRight', 'Escape']);
  });

  it('忙碌时 Escape 保留对话框和输入焦点，结束后可关闭并回焦', async () => {
    const { rerender } = render(<KeyboardDialog busy />);
    const { trigger, dialog, field } = openDialog();
    const cancel = screen.getByRole('button', { name: '取消' });
    expect(cancel).toBeDisabled();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(dialog).toBeVisible();
    expect(field).toHaveFocus();
    rerender(<KeyboardDialog />);
    expect(cancel).toBeEnabled();
    fireEvent.keyDown(field, { key: 'Escape' });
    await expectClosed(dialog, trigger);
  });
});
