'use client';
import { useEffect, type RefObject } from 'react';
import { generatedRouteCatalog } from '@neocloud/surface/generated/catalog';
import { useWorkbenchStore } from '../state/use-workbench-store';

export type RecentVisitLabel = Readonly<{ href: string; label: string }>;

const entityRoutes = new Set([
  '/reference-resources/detail',
  '/reference-resources/edit',
  '/users/detail',
  '/users/edit',
  '/roles/detail',
  '/roles/edit',
  '/notifications/detail',
  '/audit-logs/detail',
]);

/** Record committed catalog pages. Only entity identity is retained from search parameters. */
export function useRecentVisitRecorder(
  contentRef: RefObject<HTMLElement | null> | null,
  pathname: string,
  searchId: string | null,
  labels?: readonly RecentVisitLabel[],
): void {
  const entityPage = /\/(detail|edit)$/.test(pathname);
  const id = entityPage ? searchId : null;
  useEffect(() => {
    const content = contentRef?.current;
    if (!content) return;
    if (
      pathname !== '/' &&
      !generatedRouteCatalog.routes.some((route) => route.pattern === pathname)
    )
      return;
    if (entityPage && !id) return;
    const href =
      id && entityRoutes.has(pathname) ? `${pathname}?id=${encodeURIComponent(id)}` : pathname;
    let frame = 0;
    let previous = '';
    const record = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const title =
          content.querySelector('h1')?.textContent?.trim() ||
          labels?.find((entry) => entry.href === pathname)?.label;
        if (!title || location.pathname !== pathname) return;
        if (entityPage && new URLSearchParams(location.search).get('id') !== id) return;
        const signature = href + ':' + title;
        if (signature === previous) return;
        previous = signature;
        useWorkbenchStore.getState().recordVisit({ pathname: href, title });
      });
    };
    const observer = new MutationObserver(record);
    observer.observe(content, { childList: true, subtree: true, characterData: true });
    record();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [contentRef, pathname, labels, entityPage, id]);
}
