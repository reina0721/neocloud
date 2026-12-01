'use client';
import { useSearchParams } from 'next/navigation';
import { defaultUserQuery, userQuerySchema } from '../../../src/identity/model';
import { UsersPage } from '../src/users-page';
export default function UsersRoute() {
  const params = useSearchParams();
  const parsed = userQuerySchema.safeParse({
    q: params.get('q') ?? defaultUserQuery.q,
    status: params.get('status') ?? defaultUserQuery.status,
    roleId: params.get('roleId') ?? defaultUserQuery.roleId,
    sort: params.get('sort') ?? defaultUserQuery.sort,
    direction: params.get('direction') ?? defaultUserQuery.direction,
    page: params.has('page') ? Number(params.get('page')) : defaultUserQuery.page,
    pageSize: params.has('pageSize') ? Number(params.get('pageSize')) : defaultUserQuery.pageSize,
  });
  return <UsersPage location={params.toString()} query={parsed.success ? parsed.data : null} />;
}
