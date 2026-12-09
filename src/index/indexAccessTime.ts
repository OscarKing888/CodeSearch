import type { IndexMeta } from './types';

export function latestIndexAccessTime(...times: (number | undefined | null)[]): number | undefined {
  let latest: number | undefined;
  for (const time of times) {
    if (typeof time === 'number' && time > (latest ?? 0) && Number.isFinite(new Date(time).getTime())) {
      latest = time;
    }
  }
  return latest;
}

/** Keep the preferred catalog row while sharing access history for the same database. */
export function withLatestIndexAccess(preferred: IndexMeta, other: IndexMeta): IndexMeta {
  const latest = latestIndexAccessTime(preferred.lastAccessedAt, other.lastAccessedAt);
  return latest === preferred.lastAccessedAt ? preferred : { ...preferred, lastAccessedAt: latest };
}
