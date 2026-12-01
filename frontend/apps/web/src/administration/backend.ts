import { z } from 'zod';
import {
  accountPreferencesSchema,
  managedAccountSessionPageSchema,
  managedAccountSessionQuerySchema,
  managedAccountSessionRevokeSchema,
  profileSchema,
  securityAuditPageSchema,
  organizationItemSchema,
  assignmentSchema,
  menuSchema,
  dictionariesSchema,
  todoSchema,
  dashboardSchema,
  tokenSchema,
  permissionSchema,
  passwordPolicySchema,
  type AdministrationPort,
} from '@neocloud/surface/administration';
import { identifierSchema } from '@neocloud/surface/identity';
import { refreshServerNavigation } from '../state/use-server-navigation';
import { createJsonClient, ApiError } from '../api/json-client';
import { createRuntimePort, readRuntimeInformation } from './runtime-backend';
import { IdentityError } from '@neocloud/surface/identity/runtime';
import { createAccountRequest } from '../api/account-request';

export function createAdministrationPort(
  base: string,
  currentUserId?: () => string | null,
): AdministrationPort {
  function ownerGuard() {
    const owner = currentUserId?.();
    return () => {
      if (currentUserId && (!owner || owner !== currentUserId())) throw new ApiError('http', 401);
    };
  }
  const json: ReturnType<typeof createJsonClient> = async (path, options) => {
    const assertOwner = ownerGuard();
    assertOwner();
    const transport = createJsonClient(
      base,
      currentUserId ? createAccountRequest(currentUserId, currentUserId()) : fetch,
    );
    try {
      return await transport(path, options);
    } finally {
      assertOwner();
    }
  };
  const native = '/native';
  const list = <T>(schema: z.ZodType<T>) =>
    z.object({
      items: z.array(schema),
      total: z.number().optional(),
      offset: z.number().optional(),
      limit: z.number().optional(),
    });
  async function all<T>(path: string, schema: z.ZodType<T>): Promise<T[]> {
    const assertOwner = ownerGuard();
    assertOwner();
    const items: T[] = [];
    for (let offset = 0; ; offset += 100) {
      const value = list(schema).parse(
        await json(`${path}${path.includes('?') ? '&' : '?'}offset=${offset}&limit=100`),
      );
      assertOwner();
      items.push(...value.items);
      if (value.total === undefined || items.length >= value.total) break;
      if (value.items.length === 0) throw new ApiError('protocol');
    }
    return items;
  }
  async function write(
    path: string,
    body: unknown = {},
    method: 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'POST',
    headers?: Readonly<Record<string, string>>,
  ) {
    return json(path, { method, body, ...(headers ? { headers } : {}) });
  }
  async function securityOperation<T>(
    operation: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const owner = currentUserId?.();
    signal?.throwIfAborted();
    try {
      const value = await operation();
      signal?.throwIfAborted();
      return value;
    } catch (error) {
      if (currentUserId && (!owner || owner !== currentUserId()))
        throw new IdentityError('unauthenticated');
      signal?.throwIfAborted();
      if (error instanceof z.ZodError) throw new IdentityError('protocol');
      if (!(error instanceof ApiError)) throw error;
      if (error.code === 'network' || error.code === 'timeout' || error.code === 'protocol')
        throw new IdentityError(error.code);
      const status = error.status;
      throw new IdentityError(
        status === 401
          ? 'unauthenticated'
          : status === 403
            ? 'forbidden'
            : status === 404
              ? 'not-found'
              : status === 409 || status === 412
                ? 'conflict'
                : status === 400 || status === 422
                  ? 'validation'
                  : 'unavailable',
      );
    }
  }
  return {
    passwordPolicy: {
      read: (signal) =>
        securityOperation(async () => {
          const value = await json('/system/password-policy', signal ? { signal } : {});
          return passwordPolicySchema.parse(value);
        }, signal),
      update: (value) =>
        securityOperation(async () =>
          passwordPolicySchema.parse(await write('/system/password-policy', value, 'PUT')),
        ),
      reset: (version) =>
        securityOperation(async () =>
          passwordPolicySchema.parse(await write('/system/password-policy', { version }, 'DELETE')),
        ),
    },
    preferences: async (signal) =>
      accountPreferencesSchema.parse(
        await json(native + '/iam/self/preferences', signal ? { signal } : undefined),
      ),
    savePreferences: async (value, signal) =>
      accountPreferencesSchema.parse(
        await json(native + '/iam/self/preferences', {
          method: 'PATCH',
          body: value,
          ...(signal ? { signal } : {}),
        }),
      ),
    profile: async () => profileSchema.parse(await json(native + '/iam/self/profile')),
    saveProfile: async (value) => {
      await write(
        native + '/iam/self/profile',
        {
          expectedVersion: value.version,
          nickname: value.nickname,
          bio: value.bio,
          birthDate: value.birthDate,
        },
        'PATCH',
      );
    },
    organization: (kind) => all(`${native}/organization/${kind}`, organizationItemSchema),
    saveOrganization: async (kind, draft, existing) => {
      const path = `${native}/organization/${kind}${existing ? '/' + encodeURIComponent(existing.id) : ''}`;
      const details =
        kind === 'departments' ? { leader: draft.leader ?? '', remark: draft.remark ?? '' } : {};
      const body = existing
        ? {
            ...details,
            version: existing.version,
            name: draft.name,
            active: draft.active,
            archived: draft.archived,
            ...(kind === 'departments'
              ? { parentId: draft.parentId || undefined, clearParent: !draft.parentId }
              : {}),
          }
        : {
            ...details,
            code: draft.code,
            name: draft.name,
            ...(kind === 'departments' && draft.parentId ? { parentId: draft.parentId } : {}),
          };
      await write(path, body, existing ? 'PATCH' : 'POST');
    },
    assignment: async (accountId) =>
      assignmentSchema.parse(
        await json(`${native}/organization/accounts/${encodeURIComponent(accountId)}/assignment`),
      ),
    assign: async (value) => {
      await write(
        `${native}/organization/accounts/${encodeURIComponent(value.accountId)}/assignment`,
        {
          departmentId: value.departmentId ?? null,
          positionIds: value.positionIds,
          expectedVersion: value.version,
        },
        'PUT',
      );
    },
    menus: async () =>
      z.object({ items: z.array(menuSchema) }).parse(await json(`${native}/navigation/menus`))
        .items,
    saveMenu: async (value) => {
      await write(
        `${native}/navigation/menus/${encodeURIComponent(value.id)}`,
        {
          version: value.version,
          enabled: value.enabled,
          parentOverride: value.parentId,
          orderOverride: value.order,
          label: value.label,
          permission: value.permission,
        },
        'PUT',
      );
      void refreshServerNavigation(base).catch(() => undefined);
    },
    dictionaries: async () => dictionariesSchema.parse(await json('/dictionaries')),
    saveDictionary: async (value, existing) =>
      dictionariesSchema.parse(
        await write(
          `/dictionaries${existing ? '/' + encodeURIComponent(existing.id) : ''}`,
          { ...value, ...(existing ? { version: existing.version } : {}) },
          existing ? 'PATCH' : 'POST',
        ),
      ),
    removeDictionary: async (value) =>
      dictionariesSchema.parse(
        await write(
          `/dictionaries/${encodeURIComponent(value.id)}`,
          { version: value.version },
          'DELETE',
        ),
      ),
    saveDictionaryItem: async (typeId, value, existing) =>
      dictionariesSchema.parse(
        await write(
          existing
            ? `/dictionary-items/${encodeURIComponent(existing.id)}`
            : `/dictionaries/${encodeURIComponent(typeId)}/items`,
          { ...value, ...(existing ? { version: existing.version } : {}) },
          existing ? 'PATCH' : 'POST',
        ),
      ),
    removeDictionaryItem: async (value) =>
      dictionariesSchema.parse(
        await write(
          `/dictionary-items/${encodeURIComponent(value.id)}`,
          { version: value.version },
          'DELETE',
        ),
      ),
    todos: async () => {
      const items: z.infer<typeof todoSchema>[] = [];
      for (let page = 1; ; page++) {
        const value = z
          .object({ items: z.array(todoSchema), total: z.number() })
          .parse(await json('/todos?page=' + page + '&pageSize=50'));
        items.push(...value.items);
        if (items.length >= value.total) break;
        if (value.items.length === 0) throw new ApiError('protocol');
      }
      return items;
    },
    createTodo: async (title) => {
      await write('/todos', { title });
    },
    completeTodo: async (id) => {
      await write(`/todos/${encodeURIComponent(id)}/complete`, {}, 'PATCH');
    },
    dashboard: async () => dashboardSchema.parse(await json('/dashboard')),
    mfaStatus: async () =>
      z.object({ registered: z.boolean() }).parse(await json(`${native}/iam/self/mfa`)).registered,
    beginMfa: () =>
      securityOperation(async () =>
        z
          .object({ secret: z.string(), uri: z.string() })
          .parse(await write(`${native}/iam/self/mfa`)),
      ),
    confirmMfa: (code) =>
      securityOperation(
        async () =>
          z
            .object({ recoveryCodes: z.array(z.string()) })
            .parse(await write(`${native}/iam/self/mfa/confirm`, { code })).recoveryCodes,
      ),
    disableMfa: (code) =>
      securityOperation(async () => {
        await write(`${native}/iam/self/mfa/disable`, { code });
      }),
    tokens: () => securityOperation(() => all(`${native}/iam/api-tokens?status=all`, tokenSchema)),
    createToken: async (name, scopes, description = '', expiresAt) =>
      securityOperation(async () =>
        tokenSchema.parse(
          await write(`${native}/iam/api-tokens`, {
            name,
            scopes,
            description,
            ...(expiresAt ? { expiresAt } : {}),
          }),
        ),
      ),
    updateToken: async (value) =>
      securityOperation(async () => {
        await write(
          `${native}/iam/api-tokens/${encodeURIComponent(value.id)}`,
          {
            name: value.name,
            description: value.description ?? '',
            ...(value.expiresAt ? { expiresAt: value.expiresAt } : { neverExpires: true }),
          },
          'PATCH',
          { 'If-Match': '"' + String(value.version) + '"' },
        );
      }),
    tokenAction: async (id, action, version) =>
      securityOperation(async () => {
        const result = await write(
          `${native}/iam/api-tokens/${encodeURIComponent(id)}/${action}`,
          {},
          'POST',
          { 'If-Match': '"' + String(version) + '"' },
        );
        return action === 'rotate' ? tokenSchema.parse(result) : null;
      }),
    permissions: () =>
      securityOperation(async () =>
        z.array(permissionSchema).parse(await json(`${native}/iam/permissions`)),
      ),
    archiveAccount: (id, version) =>
      securityOperation(async () => {
        await write(`${native}/iam/accounts/${encodeURIComponent(id)}/archive`, {}, 'POST', {
          'If-Match': '"' + String(version) + '"',
        });
      }),
    resetPassword: (id, password, version) =>
      securityOperation(async () => {
        await write(
          `${native}/iam/accounts/${encodeURIComponent(id)}/password-reset`,
          { password },
          'POST',
          { 'If-Match': '"' + String(version) + '"' },
        );
      }),
    accountSessions: {
      list: (accountId, query, signal) =>
        securityOperation(async () => {
          const request = managedAccountSessionQuerySchema.safeParse(query);
          if (!identifierSchema.safeParse(accountId).success || !request.success)
            throw new IdentityError('validation');
          const { offset, limit, status } = request.data;
          const params = new URLSearchParams({
            accountId,
            offset: String(offset),
            limit: String(limit),
            status,
          });
          const page = managedAccountSessionPageSchema.parse(
            await json(`${native}/iam/sessions?${params}`, signal ? { signal } : {}),
          );
          if (
            page.offset !== offset ||
            page.limit !== limit ||
            page.items.length > limit ||
            page.items.some((item) => item.accountId !== accountId) ||
            new Set(page.items.map((item) => item.idHash)).size !== page.items.length
          )
            throw new IdentityError('protocol');
          return page;
        }, signal),
      revoke: (accountId, idHashes) =>
        securityOperation(async () => {
          const request = managedAccountSessionRevokeSchema.safeParse({ idHashes });
          if (!identifierSchema.safeParse(accountId).success || !request.success)
            throw new IdentityError('validation');
          const params = new URLSearchParams({ accountId });
          if ((await write(`${native}/iam/sessions/revoke?${params}`, request.data)) !== null)
            throw new IdentityError('protocol');
        }),
    },
    beginArchive: async () =>
      z.object({ confirmationId: z.string() }).parse(await write(`${native}/iam/self/archive`))
        .confirmationId,
    confirmArchive: async (confirmationId) => {
      await write(`${native}/iam/self/archive/confirm`, { confirmationId });
    },
    endSession: () => window.location.replace('/login'),
    rolePermissions: (id) =>
      securityOperation(async () => {
        const grants = z
          .object({
            roleId: z.string(),
            roleVersion: z.number().int().positive(),
            permissionKeys: z.array(z.string()),
          })
          .parse(await json(native + '/iam/roles/' + encodeURIComponent(id) + '/permissions'));
        if (
          grants.roleId !== id ||
          new Set(grants.permissionKeys).size !== grants.permissionKeys.length
        )
          throw new IdentityError('protocol');
        return grants;
      }),
    replaceRolePermissions: (value) =>
      securityOperation(async () => {
        await write(
          native + '/iam/roles/' + encodeURIComponent(value.roleId) + '/permissions',
          { expectedRoleVersion: value.roleVersion, permissionKeys: value.permissionKeys },
          'PUT',
        );
      }),
    renameRole: (id, version, name) =>
      securityOperation(async () => {
        const assertOwner = ownerGuard();
        const path = native + '/iam/roles/' + encodeURIComponent(id);
        const role = z
          .object({
            role: z.object({
              id: z.string(),
              version: z.number().int().positive(),
              description: z.string(),
            }),
          })
          .parse(await json(path)).role;
        assertOwner();
        if (role.id !== id) throw new IdentityError('protocol');
        if (role.version !== version) throw new IdentityError('conflict', 'stale-version');
        await write(
          path,
          { expectedRoleVersion: version, name, description: role.description },
          'PATCH',
        );
      }),
    securityAudit: (cursor, signal) =>
      readRuntimeInformation(
        async () => {
          const result = securityAuditPageSchema.safeParse(
            await json(
              native +
                '/auth/audit?limit=20' +
                (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
              signal ? { signal } : {},
            ),
          );
          if (!result.success) throw new ApiError('protocol');
          return result.data;
        },
        currentUserId,
        signal,
      ),
    runtime: createRuntimePort(
      (signal) => json('/system/runtime', signal ? { signal } : {}),
      currentUserId,
    ),
  };
}
