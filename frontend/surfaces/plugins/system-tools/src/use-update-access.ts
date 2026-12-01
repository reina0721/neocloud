'use client';

import { useCallback } from 'react';
import {
  canOpenMaintenance,
  type MaintenanceAccess,
  type NativeUpdateStatus,
  type RuntimePort,
} from '../../../src/administration/runtime-model';
import { useCatalogRequest } from './use-catalog-request';

type UpdateAccess = { kind: 'available'; status: NativeUpdateStatus } | { kind: MaintenanceAccess };

export function useUpdateAccess(
  runtime: Pick<RuntimePort, 'nativeUpdate' | 'maintenanceAccess'>,
  enabled = true,
) {
  const readAccess = useCallback(
    async (signal: AbortSignal): Promise<UpdateAccess> => {
      const native = await runtime.nativeUpdate(signal);
      if (native.kind === 'available') return native;
      if (native.kind === 'owner-required') return { kind: native.kind };
      return { kind: await runtime.maintenanceAccess(signal) };
    },
    [runtime],
  );
  return useCatalogRequest(readAccess, enabled);
}

export function updateEntry(
  kind: UpdateAccess['kind'],
): 'native-update' | 'public-upgrade-request' | 'gateway' | undefined {
  if (kind === 'available') return 'native-update';
  if (kind === 'public-upgrade-request') return kind;
  if (canOpenMaintenance(kind)) return 'gateway';
  return undefined;
}
