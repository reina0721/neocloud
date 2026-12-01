import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyTextToClipboard } from './text-clipboard';

const link = 'http://files.example.test/share#token=fixture';

afterEach(() => vi.unstubAllGlobals());

describe('copyTextToClipboard', () => {
  it('保留浏览器剪贴板拒绝的原因', async () => {
    const cause = new DOMException('Clipboard permission denied', 'NotAllowedError');
    const writeText = vi.fn().mockRejectedValue(cause);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const execCommand = vi.fn();
    vi.stubGlobal('document', { execCommand });

    await expect(copyTextToClipboard(link)).rejects.toMatchObject({
      code: 'clipboard-unavailable',
      cause,
    });
    expect(writeText).toHaveBeenCalledWith(link);
    expect(execCommand).not.toHaveBeenCalled();
  });

  it('没有 Clipboard API 时只在本次复制事件中写入链接', async () => {
    vi.stubGlobal('navigator', {});
    const target = new EventTarget();
    const setData = vi.fn();
    const event = () =>
      Object.assign(new Event('copy', { cancelable: true }), { clipboardData: { setData } });
    const execCommand = vi.fn(() => {
      const copy = event();
      target.dispatchEvent(copy);
      return copy.defaultPrevented;
    });
    vi.stubGlobal('document', Object.assign(target, { execCommand }));

    await copyTextToClipboard(link);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(setData).toHaveBeenCalledExactlyOnceWith('text/plain', link);
    target.dispatchEvent(event());
    expect(setData).toHaveBeenCalledTimes(1);
  });

  it('兼容复制没有实际写入时报告失败', async () => {
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', Object.assign(new EventTarget(), { execCommand: () => true }));

    await expect(copyTextToClipboard(link)).rejects.toMatchObject({
      code: 'clipboard-unavailable',
    });
  });
});
