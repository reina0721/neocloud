'use client';
import { useState } from 'react';
import { useIdentityPort } from './context';
import type { IdentityErrorCode } from './errors';
import { useIdentityQuery } from './use-query';
/** Current authorization projection. A refresh can retain the last result for the same account. */
export function useProductAccess({ retainDuringRefresh = false } = {}) {
  const result = useIdentityQuery('product.access', (port) => port.access());
  return { ...result, data: result.loading && !retainDuringRefresh ? null : result.data };
}

const temporaryFailures = new Set<IdentityErrorCode>([
  'network',
  'timeout',
  'unavailable',
  'persistence',
]);

/** 同一账号的上次授权仅用于保留已打开的界面。提交操作需要本次授权。 */
export function useProductAccessWithSnapshot() {
  const access = useProductAccess();
  const accountId = useIdentityPort().currentUserId();
  const data = accountId && access.data?.user.id === accountId ? access.data : null;
  const waiting = access.loading || (access.error && temporaryFailures.has(access.error.code));
  const [snapshot, setSnapshot] = useState({ accountId, data });
  if (snapshot.accountId !== accountId || (!waiting && snapshot.data !== data)) {
    setSnapshot({ accountId, data });
  }
  return {
    ...access,
    accountId,
    data,
    retained: waiting && snapshot.accountId === accountId ? snapshot.data : null,
  };
}
