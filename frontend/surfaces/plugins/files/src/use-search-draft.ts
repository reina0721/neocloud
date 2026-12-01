import { useState } from 'react';

/** 网址变化后丢弃旧草稿，防止浏览器后退时恢复已经离开过的输入。 */
export function useSearchDraft(scope: string, applied: string) {
  const [draft, setDraft] = useState<Readonly<{ scope: string; value: string }>>();
  if (draft && draft.scope !== scope) setDraft(undefined);
  return [
    draft?.scope === scope ? draft.value : applied,
    (value: string) => setDraft({ scope, value }),
    () => setDraft(undefined),
  ] as const;
}
