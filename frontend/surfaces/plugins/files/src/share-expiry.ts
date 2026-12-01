import {
  instantWallTime,
  wallTimeInstant,
  type TimeOccurrence,
  type WallTimeResult,
} from '@neocloud/i18n/temporal';
import type { ShareExpiryChange } from '../../../src/files/sharing';

export const shareExpiryPresetHours = [1, 24, 168, 720] as const;
export type ShareExpiryDraft = Readonly<{
  mode: 'default' | 'keep' | `${(typeof shareExpiryPresetHours)[number]}` | 'maximum' | 'custom';
  day: string;
  clock: string;
  timeZone: string;
  occurrence: TimeOccurrence;
}>;
const millisecondsPerHour = 60 * 60 * 1000;
const defaultExpiryHours = 24;
export function initialShareExpiry(timeZone: string, current?: string): ShareExpiryDraft {
  const value =
    current ?? new Date(Date.now() + defaultExpiryHours * millisecondsPerHour).toISOString();
  return {
    mode: current ? 'keep' : 'default',
    ...instantWallTime(value, timeZone),
    occurrence: 'reject',
  };
}
export type ShareExpiryResult =
  | Readonly<{ ok: true; value: ShareExpiryChange | undefined }>
  | Exclude<WallTimeResult, { ok: true }>;

export function shareExpiryAvailable(mode: ShareExpiryDraft['mode'], maxAgeSeconds?: number) {
  if (mode === 'default' || mode === 'keep') return true;
  if (maxAgeSeconds === undefined) return false;
  return mode === 'custom' || mode === 'maximum' || Number(mode) * 3600 <= maxAgeSeconds;
}

export function resolveShareExpiry(draft: ShareExpiryDraft, current?: string): ShareExpiryResult {
  if (draft.mode === 'default') return { ok: true, value: undefined };
  if (draft.mode === 'keep')
    return current ? { ok: true, value: { expiresAt: current } } : { ok: false, code: 'invalid' };
  if (draft.mode === 'custom') {
    const result = wallTimeInstant(draft, draft.occurrence);
    return result.ok ? { ok: true, value: { expiresAt: result.instant } } : result;
  }
  return {
    ok: true,
    value: { expiresAfter: draft.mode === 'maximum' ? 'maximum' : draft.mode + 'h' },
  };
}
