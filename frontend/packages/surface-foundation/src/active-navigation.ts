import {
  flattenNavigationLeaves,
  normalizePathnameForComparison,
  parseResolvedHref,
  type NavigationLeafPath,
} from '@neocloud/core';
import type { NavigationGroup } from '@neocloud/types';

export type NavigationCurrent = 'page' | 'location';

export type ActiveNavigation = NavigationLeafPath &
  Readonly<{ groupId: string; current: NavigationCurrent }>;

function navigationPath(href: string) {
  return normalizePathnameForComparison(parseResolvedHref(href).pathname);
}

/** 仅从可见导航定位当前页或所属分区。 */
export function resolveActiveNavigation(
  groups: readonly NavigationGroup[],
  currentPath: string,
): ActiveNavigation | null {
  const pathname = navigationPath(currentPath);
  let match: ActiveNavigation | null = null;
  let matchedLength = 0;
  for (const group of groups) {
    for (const candidate of flattenNavigationLeaves(group.items)) {
      const path = navigationPath(candidate.leaf.href);
      if (!path.startsWith('/') || path.startsWith('//')) continue;
      if (path === pathname) return { ...candidate, groupId: group.id, current: 'page' };
      if (path === '/' || path.length <= matchedLength || !pathname.startsWith(path + '/'))
        continue;
      match = { ...candidate, groupId: group.id, current: 'location' };
      matchedLength = path.length;
    }
  }
  return match;
}
