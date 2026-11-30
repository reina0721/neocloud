import { TextField } from '@neocloud/ui-adapter/form-field';
import { useFeedback } from '@neocloud/ui-adapter/feedback-context';
import { FeedbackPresence } from '@neocloud/ui-adapter/feedback-presence';
import { FeedbackProvider } from '@neocloud/ui-adapter/feedback-provider';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

function FeedbackHarness({ onAction }: Readonly<{ onAction: () => void }>) {
  const { notify } = useFeedback();
  return (
    <>
      <TextField label="未提交草稿" defaultValue="" />
      <button
        type="button"
        onClick={() =>
          notify({
            title: '同步已完成',
            description: '当前页面已获得最新状态。',
            tone: 'success',
            duration: 'persistent',
            action: { label: '查看详情', onPress: onAction },
          })
        }
      >
        发送反馈
      </button>
    </>
  );
}

function inlineFeedback(visible: boolean) {
  return (
    <FeedbackPresence visible={visible}>
      <button type="button">内联动作</button>
    </FeedbackPresence>
  );
}

function finishAnimation(element: Element, animationName: string) {
  // JSDOM 没有 AnimationEvent，React 因此使用带 WebKit 前缀的事件。
  const eventType =
    typeof window.AnimationEvent === 'undefined' ? 'webkitAnimationEnd' : 'animationend';
  const event = new Event(eventType, { bubbles: true });
  Object.defineProperty(event, 'animationName', { value: animationName });
  fireEvent(element, event);
}

describe('FeedbackProvider', () => {
  it('只通过项目契约入队、执行动作并关闭 Toast', async () => {
    const onAction = vi.fn();
    render(
      <FeedbackProvider closeLabel="关闭反馈" loadingLabel="正在加载反馈">
        <FeedbackHarness onAction={onAction} />
      </FeedbackProvider>,
    );

    const draft = screen.getByRole('textbox', { name: '未提交草稿' });
    fireEvent.change(draft, { target: { value: '尚未保存的输入' } });
    fireEvent.click(screen.getByRole('button', { name: '发送反馈' }));
    expect(await screen.findByText('同步已完成')).toBeVisible();
    expect(screen.getByRole('textbox', { name: '未提交草稿' })).toBe(draft);
    expect(draft).toHaveValue('尚未保存的输入');
    expect(screen.getByText('当前页面已获得最新状态。')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: '查看详情' }));
    expect(onAction).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '关闭反馈' }));
    await waitFor(() => expect(screen.queryByText('同步已完成')).not.toBeInTheDocument());
  });

  it('FeedbackPresence 退出时立即脱离交互树，并支持快速反转', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    try {
      const { container, rerender } = render(inlineFeedback(true));
      const action = screen.getByRole('button', { name: '内联动作' });
      const presence = container.firstElementChild as HTMLElement;
      const nextFrame = () =>
        act(() => {
          vi.advanceTimersToNextFrame();
        });

      rerender(inlineFeedback(false));
      expect(presence).toHaveAttribute('aria-hidden', 'true');
      expect(presence).toHaveAttribute('inert');
      expect(screen.queryByRole('button', { name: '内联动作' })).not.toBeInTheDocument();
      nextFrame();
      expect(presence).toHaveAttribute('data-presence', 'exit');
      finishAnimation(action, 'feedback-exit');
      expect(presence).toBeInTheDocument();

      rerender(inlineFeedback(true));
      expect(screen.getByRole('button', { name: '内联动作' })).toBe(action);
      expect(presence).not.toHaveAttribute('aria-hidden');
      expect(presence).not.toHaveAttribute('inert');
      nextFrame();
      expect(presence).toHaveAttribute('data-presence', 'enter');
      finishAnimation(presence, 'feedback-exit');
      expect(presence).toHaveAttribute('data-presence', 'enter');

      rerender(inlineFeedback(false));
      nextFrame();
      expect(presence).toHaveAttribute('data-presence', 'exit');
      finishAnimation(presence, 'content-fade-in');
      expect(presence).toBeInTheDocument();
      finishAnimation(presence, 'feedback-exit');
      expect(container.firstElementChild).toBeNull();

      rerender(inlineFeedback(true));
      nextFrame();
      expect(screen.getByRole('button', { name: '内联动作' })).toBeVisible();
      const reopened = container.firstElementChild as HTMLElement;
      expect(reopened).toHaveAttribute('data-presence', 'enter');
      finishAnimation(reopened, 'content-rise-in');
      expect(reopened).toHaveAttribute('data-presence', 'stable');
    } finally {
      vi.useRealTimers();
    }
  });

  it('FeedbackPresence 提交退出样式后即可接收一次动画结束事件', async () => {
    const { container, rerender } = render(inlineFeedback(true));
    const observer = new MutationObserver(() => {
      const presence = container.firstElementChild;
      if (presence?.getAttribute('data-presence') !== 'exit') return;
      observer.disconnect();
      finishAnimation(presence, 'feedback-exit');
    });
    observer.observe(container, {
      attributes: true,
      subtree: true,
      attributeFilter: ['data-presence'],
    });
    try {
      rerender(inlineFeedback(false));
      await waitFor(() => expect(container.firstElementChild).toBeNull());
    } finally {
      observer.disconnect();
    }
  });
});
