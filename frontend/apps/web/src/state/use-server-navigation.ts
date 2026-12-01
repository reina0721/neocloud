import { createAppStore } from '@neocloud/state-foundation';
import type { NavigationOverrides } from './use-navigation-admin-store';

export const useServerNavigationStore = createAppStore<{
  overrides: NavigationOverrides;
  ready: boolean;
  failed: boolean;
}>(() => ({ overrides: {}, ready: false, failed: false }));
let pendingRefresh: AbortController | undefined;

export async function refreshServerNavigation(base: string): Promise<void> {
  pendingRefresh?.abort();
  const request = new AbortController();
  pendingRefresh = request;
  try {
    const { loadNavigation } = await import('./navigation-response');
    if (request.signal.aborted) return;
    const result = await loadNavigation(base, request.signal);
    if (request.signal.aborted) return;
    const overrides: Record<string, NavigationOverrides[string]> = {};
    for (const menu of result.items) {
      overrides[menu.id] = {
        version: menu.version,
        hidden: !menu.enabled,
        order: menu.order,
        parentId: menu.parentId,
        ...(menu.label ? { label: menu.label } : {}),
        ...(menu.permission ? { permission: menu.permission } : {}),
      };
    }
    useServerNavigationStore.setState({ overrides, ready: true, failed: false });
  } catch (error) {
    if (request.signal.aborted) return;
    useServerNavigationStore.setState({ ready: false, failed: true });
    throw error;
  } finally {
    if (pendingRefresh === request) pendingRefresh = undefined;
  }
}
