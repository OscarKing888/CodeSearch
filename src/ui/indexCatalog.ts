import { IndexMeta } from '../index/types';
import { withLatestIndexAccess } from '../index/indexAccessTime';
import { canonicalPathKey } from '../index/sharedIndexStorage';

/**
 * Builds the management-panel catalog with active services taking precedence.
 *
 * Another window may remove an entry from the shared per-editor registry while
 * this process still has the database open. Keeping active entries in this
 * union ensures the panel can still show and close those services. Deduplicate
 * by both registry id and physical database path so a stale/duplicate catalog
 * row cannot create a second card for an active database.
 *
 * `externalIndexes` (peer IDE registries) are appended last so a local or
 * active entry for the same physical DB always wins the card.
 */
export function mergeIndexCatalog(
  registryIndexes: readonly IndexMeta[],
  activeIndexes: readonly IndexMeta[],
  externalIndexes: readonly IndexMeta[] = []
): IndexMeta[] {
  const byPath = new Map<string, IndexMeta>();
  const seenIds = new Set<string>();

  const append = (meta: IndexMeta): void => {
    const pathKey = canonicalPathKey(meta.dbPath);
    const existing = byPath.get(pathKey);
    if (existing) {
      byPath.set(pathKey, withLatestIndexAccess(existing, meta));
      return;
    }
    if (seenIds.has(meta.id)) {
      return;
    }
    seenIds.add(meta.id);
    byPath.set(pathKey, meta);
  };

  for (const meta of activeIndexes) {
    append(meta);
  }
  for (const meta of registryIndexes) {
    append(meta);
  }
  for (const meta of externalIndexes) {
    append(meta);
  }
  return Array.from(byPath.values());
}
