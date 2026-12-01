'use client';

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { FileBrowseQuery, FilesPort } from '../../../src/files/model';
import { fileSearchQueryLimits } from '../../../src/files/search-query-limits.generated';
import { useFileSearchValidation } from '../../../src/files/use-file-search-validation';

const searchDelayMs = 300;
const navigationLimitMs = 10_000;

type SearchEdit = Readonly<{ value: string; automatic: boolean; due: number }>;
type SentSearch = Readonly<{ href: string; value: string; timedOut?: true }>;
type SearchSession = Readonly<{
  port: FilesPort;
  href: string;
  automatic: boolean;
  identity: object;
  draft: string | undefined;
  queued: SearchEdit | undefined;
  sent: SentSearch | undefined;
  hasAutomaticEntry: boolean;
}>;

function newSession(port: FilesPort, href: string, automatic: boolean): SearchSession {
  return {
    port,
    href,
    automatic,
    identity: {},
    draft: undefined,
    queued: undefined,
    sent: undefined,
    hasAutomaticEntry: false,
  };
}

export function useWorkspaceSearch({
  port,
  href,
  query,
  isFiles,
  automatic,
}: Readonly<{
  port: FilesPort;
  href: string;
  query: FileBrowseQuery;
  isFiles: boolean;
  automatic: boolean;
}>) {
  const applied = isFiles ? (query.search ?? '') : '';
  const [session, setSession] = useState(() => newSession(port, href, automatic));
  if (session.port !== port || session.href !== href) {
    // 只有自己发出的完整目标地址才承接当前输入。较晚的键入不会被这次提交覆盖。
    setSession(
      session.port === port && session.sent?.href === href
        ? {
            ...session,
            href,
            automatic,
            sent: undefined,
            draft: session.draft === session.sent.value ? undefined : session.draft,
          }
        : newSession(port, href, automatic),
    );
  } else if (session.automatic !== automatic) {
    setSession({ ...session, automatic, queued: undefined, hasAutomaticEntry: false });
  }
  const search = session.draft ?? applied;
  const awaitingSearch = session.sent?.timedOut ? undefined : session.sent;
  const validation = useFileSearchValidation(href, search, fileSearchQueryLimits.files);
  const composing = useRef(false);
  const compositionEnter = useRef(false);

  useLayoutEffect(() => {
    composing.current = false;
    compositionEnter.current = false;
  }, [session.identity]);

  useLayoutEffect(
    () =>
      port.subscribeHistoryTraversal(() => {
        setSession((current) => newSession(current.port, current.href, current.automatic));
      }),
    [port],
  );

  const apply = useEffectEvent((edit: SearchEdit) => {
    if (session.queued !== edit || awaitingSearch || composing.current || search !== edit.value)
      return;
    const next: FileBrowseQuery = {
      ...(isFiles ? query : {}),
      search: edit.value,
      page: '',
      cursor: '',
    };
    const target = port.destinationHref('files', next);
    if (target === href || !validation.validate({ focus: !edit.automatic })) {
      setSession({ ...session, queued: undefined });
      return;
    }
    // 第一笔自动搜索可后退，后续编辑替换该条记录。任何后续提交都等待确认。
    const replace = edit.automatic && session.hasAutomaticEntry;
    setSession({
      ...session,
      queued: undefined,
      sent: { href: target, value: edit.value },
      hasAutomaticEntry: edit.automatic,
    });
    port.navigate(
      'files',
      next,
      edit.automatic ? { fromHref: href, mode: replace ? 'replace' : 'push' } : { fromHref: href },
    );
  });

  useEffect(() => {
    if (awaitingSearch || !session.queued) return;
    const edit = session.queued;
    const timer = setTimeout(() => apply(edit), Math.max(0, edit.due - Date.now()));
    return () => clearTimeout(timer);
  }, [awaitingSearch, session.queued]);

  useEffect(() => {
    const sent = awaitingSearch;
    if (!sent) return;
    const timer = setTimeout(() => {
      // 超时后可继续输入，仍用已发出的地址识别迟到结果。
      setSession((current) =>
        current.sent === sent
          ? {
              ...current,
              sent: { ...sent, timedOut: true },
              queued: undefined,
              hasAutomaticEntry: false,
            }
          : current,
      );
    }, navigationLimitMs);
    return () => clearTimeout(timer);
  }, [awaitingSearch]);

  function change(value: string) {
    const editing = !composing.current;
    const now = Date.now();
    setSession((current) => {
      const clearing = value === '' && Boolean(applied || current.sent?.value);
      const shouldSearch = editing && (clearing || (automatic && value.trim() !== ''));
      return {
        ...current,
        draft: value,
        queued: shouldSearch
          ? { value, automatic, due: now + (clearing ? 0 : searchDelayMs) }
          : undefined,
      };
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (composing.current || compositionEnter.current || !validation.validate()) return;
    const now = Date.now();
    setSession((current) => ({
      ...current,
      queued: { value: search, automatic: false, due: now },
    }));
  }

  function keyDown(event: KeyboardEvent<HTMLFormElement>) {
    const ime =
      composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
    if (event.key === 'Enter') compositionEnter.current = ime;
    if (event.key !== 'Escape' || ime) return;
    event.preventDefault();
    validation.reset();
    setSession({ ...session, draft: undefined, queued: undefined, hasAutomaticEntry: false });
    port.focusFiles();
  }

  function blur(event: FocusEvent<HTMLFormElement>) {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
      return;
    composing.current = false;
    compositionEnter.current = false;
    setSession((current) => ({
      ...current,
      queued: current.queued?.automatic ? undefined : current.queued,
      hasAutomaticEntry: false,
    }));
  }

  return {
    search,
    validation,
    change,
    formEvents: {
      onSubmit: submit,
      onBlurCapture: blur,
      onKeyDownCapture: keyDown,
      onKeyUpCapture: (event: KeyboardEvent<HTMLFormElement>) => {
        if (event.key === 'Enter') compositionEnter.current = false;
      },
      onPointerDownCapture: () => {
        compositionEnter.current = false;
      },
      onCompositionStartCapture: () => {
        composing.current = true;
        setSession((current) => ({ ...current, queued: undefined }));
      },
      onCompositionEndCapture: () => {
        composing.current = false;
        const input = validation.inputRef.current;
        if (input) change(input.value);
      },
    },
  };
}
