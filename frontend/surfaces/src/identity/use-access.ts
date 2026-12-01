'use client';
import { useIdentityQuery, useIdentityQueryWithSnapshot } from './use-query';
/** Current authorization projection. A refresh can retain the last result for the same account. */
export function useProductAccess({ retainDuringRefresh = false } = {}) {
  const result = useIdentityQuery('product.access', (port) => port.access());
  return { ...result, data: result.loading && !retainDuringRefresh ? null : result.data };
}

/** 同一账号的上次授权仅用于保留已打开的界面。提交操作需要本次授权。 */
export function useProductAccessWithSnapshot() {
  const access = useIdentityQueryWithSnapshot('product.access', (port) => port.access());
  return {
    ...access,
    data: access.data?.user.id === access.accountId ? access.data : null,
    retained: access.retained?.user.id === access.accountId ? access.retained : null,
  };
}
