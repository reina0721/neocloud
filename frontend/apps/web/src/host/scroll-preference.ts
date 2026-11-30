import { useShellStore } from '../state/use-shell-store';

/**
 * 跳转后自动滚顶偏好（导航 → scrollToTopOnNavigate，默认开）的 Router 选项解析。
 *
 * - 开（默认）：交给 Next Router 默认行为（前进导航滚顶）——不传 scroll 选项；
 * - 关：传 `scroll: false`，Host 在目标可滚动时恢复前进导航开始前的位置（锚点定位保留）。
 *
 * 所有 Host 导航入口（navigation-port/app-shell/navigation-tree/router-text-link）
 * 统一经此解析，保证偏好一处收口。
 */
export function resolveScrollOption(): Readonly<{ scroll: false }> | undefined {
  const scrollToTop = useShellStore.getState().preferences.navigation.scrollToTopOnNavigate;
  return scrollToTop ? undefined : { scroll: false };
}

export type RouteScrollRestoration = Readonly<{
  top: number;
  signal: AbortSignal;
  finish: () => void;
}>;

/** 加载态可能让浏览器把 scrollY 钳为 0。按目标文档的实际可滚高度恢复。 */
export function observeRouteScroll(
  content: HTMLElement,
  restoration: RouteScrollRestoration,
): () => void {
  const { top, signal, finish } = restoration;
  const input = new AbortController();
  let frame = 0;

  const update = () => {
    frame = 0;
    const scroller = document.scrollingElement;
    if (signal.aborted || !content.isConnected || !scroller) return;
    const available = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const position = Math.min(top, available);
    if (window.scrollY !== position) window.scrollTo({ top: position, behavior: 'instant' });
    if (available >= top) finish();
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  const sizes = new ResizeObserver(schedule);
  sizes.observe(content);
  sizes.observe(document.body);
  for (const event of ['wheel', 'touchmove', 'pointerdown', 'keydown']) {
    window.addEventListener(event, finish, { capture: true, passive: true, signal: input.signal });
  }
  const stop = () => {
    cancelAnimationFrame(frame);
    sizes.disconnect();
    input.abort();
    signal.removeEventListener('abort', stop);
  };
  signal.addEventListener('abort', stop, { once: true });
  schedule();
  return stop;
}
