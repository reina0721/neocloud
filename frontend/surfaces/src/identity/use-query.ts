'use client';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useIdentityPort } from './context';
import { IdentityError, type IdentityErrorCode } from './errors';
import type { IdentityPort } from './model';

const temporaryFailures = new Set<IdentityErrorCode>([
  'network',
  'timeout',
  'unavailable',
  'persistence',
]);

/** Feature-owned async result; old requests never replace a different query or identity revision. */
export function useIdentityQuery<T>(
  key: string,
  load: (port: IdentityPort) => Promise<T>,
  { retainSnapshot = false } = {},
) {
  const port = useIdentityPort();
  const revision = useSyncExternalStore(
    (listener) => port.subscribe(listener),
    () => port.getRevision(),
    () => port.getRevision(),
  );
  const [retry, setRetry] = useState(0);
  const accountId = port.currentUserId();
  const scope = `${key}:${accountId ?? ''}`;
  const requestKey = `${scope}:${revision}:${retry}`;
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  }, [load]);
  const [result, setResult] = useState<
    Readonly<{
      key: string;
      scope: string;
      port: IdentityPort;
      data: T | null;
      retained: T | null;
      error: IdentityError | null;
    }>
  >({ key: '', scope, port, data: null, retained: null, error: null });
  const sameScope = result.scope === scope && result.port === port;
  if (!sameScope) {
    setResult({ key: '', scope, port, data: null, retained: null, error: null });
  }
  useEffect(() => {
    let cancelled = false;
    void loader.current(port).then(
      (data) => {
        if (!cancelled) {
          setResult({ key: requestKey, scope, port, data, retained: null, error: null });
        }
      },
      (error: unknown) => {
        if (!cancelled) {
          const issue = error instanceof IdentityError ? error : new IdentityError('unavailable');
          setResult((current) => ({
            key: requestKey,
            scope,
            port,
            data: null,
            retained:
              retainSnapshot &&
              accountId &&
              current.scope === scope &&
              current.port === port &&
              temporaryFailures.has(issue.code)
                ? (current.data ?? current.retained)
                : null,
            error: issue,
          }));
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [requestKey, scope, port, retainSnapshot, accountId]);
  const loading = !sameScope || result.key !== requestKey;
  return {
    accountId,
    data: sameScope ? result.data : null,
    retained:
      retainSnapshot && sameScope && accountId
        ? loading
          ? (result.data ?? result.retained)
          : result.retained
        : null,
    error: loading ? null : result.error,
    loading,
    reload: () => setRetry((prior) => prior + 1),
  };
}

/** 未确认的上次结果只用于保留同一账号的界面，写操作仍需本次读取成功。 */
export function useIdentityQueryWithSnapshot<T>(
  key: string,
  load: (port: IdentityPort) => Promise<T>,
) {
  const result = useIdentityQuery(key, load, { retainSnapshot: true });
  return { ...result, data: result.loading ? null : result.data };
}
