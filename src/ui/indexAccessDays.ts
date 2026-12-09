/** Calendar dates in the reader's time zone, including days across a DST change. */
export function daysSinceIndexAccess(timestamp: number | null, now = new Date()): number | null {
  if (timestamp === null || !Number.isFinite(timestamp) || timestamp <= 0) return null;
  const accessed = new Date(timestamp);
  if (Number.isNaN(accessed.getTime())) return null;
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.max(0, (day(now) - day(accessed)) / 86_400_000);
}
