import { FilesError } from '@neocloud/surface/files';

export async function copyTextToClipboard(value: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return;
    }

    // 普通 HTTP 下 Clipboard API 可能不存在。只在本次点击的同步复制事件中写入文本。
    let copied = false;
    const onCopy = (event: ClipboardEvent) => {
      if (!event.clipboardData) return;
      event.clipboardData.setData('text/plain', value);
      event.preventDefault();
      copied = true;
    };
    document.addEventListener('copy', onCopy, true);
    try {
      if (!document.execCommand('copy') || !copied)
        throw new DOMException('Clipboard write was not accepted', 'NotAllowedError');
    } finally {
      document.removeEventListener('copy', onCopy, true);
    }
  } catch (cause) {
    throw new FilesError('clipboard-unavailable', { cause });
  }
}
