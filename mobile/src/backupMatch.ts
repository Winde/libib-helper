import { primaryCreator, titleSortKey } from './collection';
import { exportRecordToItem, type ExportRecord } from './backupCsv';
import type { CachedItem } from './cache';

const digits = (value: string | undefined): string =>
  (value ?? '').replace(/[^0-9Xx]/g, '').toUpperCase();

const titleKey = (value: string | undefined): string => titleSortKey(value ?? '');

const creatorKey = (value: string | undefined): string =>
  primaryCreator(value ?? '').toLowerCase();

function push(
  index: Map<string, CachedItem[]>,
  key: string,
  item: CachedItem,
): void {
  if (!key) return;
  const list = index.get(key);
  if (list) list.push(item);
  else index.set(key, [item]);
}

export interface ReconcileResult {
  /** Rows to upsert: matched cache rows updated from the export, plus new ones. */
  items: CachedItem[];
  /** Stable export ids present in this clean CSV. */
  presentExportIds: Set<string>;
  matched: number;
  added: number;
}

/**
 * Maps CSV rows back onto cache rows. A row matches by export id first, then
 * by ISBN/UPC, then by a unique title + creator, then by a unique title. When
 * nothing is unambiguous it becomes a new `csv:` row rather than overwriting a
 * possible duplicate.
 */
export function reconcileRecords(
  libraryId: number,
  cached: readonly CachedItem[],
  records: readonly ExportRecord[],
  now: number,
): ReconcileResult {
  const byExport = new Map<string, CachedItem>();
  const byIsbn = new Map<string, CachedItem[]>();
  const byUpc = new Map<string, CachedItem[]>();
  const byTitleCreator = new Map<string, CachedItem[]>();
  const byTitle = new Map<string, CachedItem[]>();

  for (const item of cached) {
    if (item.exportId) byExport.set(item.exportId, item);
    push(byIsbn, digits(item.isbn13), item);
    push(byUpc, digits(item.upc), item);
    push(byTitleCreator, `${titleKey(item.title)}|${creatorKey(item.creators)}`, item);
    push(byTitle, titleKey(item.title), item);
  }

  const used = new Set<string>();
  const present = new Set<string>();
  const items: CachedItem[] = [];
  let matched = 0;
  let added = 0;

  for (const record of records) {
    const id = (record.id ?? '').trim();
    if (!id || present.has(id)) continue;
    present.add(id);

    const mapped = exportRecordToItem(record);
    let found = byExport.get(id);

    if (!found) {
      const candidates = [
        ...(byIsbn.get(digits(record.ean_isbn13)) ?? []),
        ...(byUpc.get(digits(record.upc_isbn10)) ?? []),
      ];
      found = candidates.find((item) => !used.has(item.id));
    }

    if (!found) {
      const key = `${titleKey(record.title)}|${creatorKey(record.creators)}`;
      const candidates = byTitleCreator.get(key) ?? [];
      if (candidates.length === 1 && !used.has(candidates[0].id)) found = candidates[0];
    }

    if (!found) {
      const candidates = byTitle.get(titleKey(record.title)) ?? [];
      if (candidates.length === 1 && !used.has(candidates[0].id)) found = candidates[0];
    }

    if (found && !used.has(found.id)) {
      used.add(found.id);
      items.push({
        ...found,
        ...mapped,
        id: found.id,
        apiId: found.apiId,
        libraryId,
        exportId: id,
        lastSeenAt: now,
        coverUrl: found.coverUrl,
        coverPath: found.coverPath,
      });
      matched += 1;
      continue;
    }

    // The row's own export id is already taken, or nothing matched.
    if (byExport.has(id)) continue;

    const newId = `csv:${id}`;
    if (used.has(newId)) continue;
    used.add(newId);
    items.push({
      ...mapped,
      id: newId,
      apiId: newId,
      libraryId,
      exportId: id,
      lastSeenAt: now,
    });
    added += 1;
  }

  return { items, presentExportIds: present, matched, added };
}

/**
 * A purge may only run when the CSV is complete and believable. Any missing or
 * duplicated id, a collection-name mismatch, or a drop of more than half since
 * the previous clean export leaves the cache untouched.
 */
export function isCleanExport(
  records: readonly ExportRecord[],
  libraryTitle: string,
  previousCount: number | undefined,
  expectedCount: number | undefined,
  previousExportIds: ReadonlySet<string> = new Set(),
): boolean {
  if (records.length === 0) return expectedCount === 0;

  const ids = new Set<string>();
  const title = libraryTitle.trim().toLowerCase();

  for (const record of records) {
    const id = (record.id ?? '').trim();
    if (!id || ids.has(id)) return false;
    ids.add(id);

    const collection = (record.collection ?? '').trim().toLowerCase();
    if (collection && collection !== title) return false;
  }

  if (previousCount !== undefined && previousCount >= 10 && records.length < previousCount * 0.5) {
    return false;
  }

  // A same-size export with a different id scheme is not a deletion wave.
  if (previousExportIds.size >= 10) {
    let overlap = 0;
    for (const id of previousExportIds) {
      if (ids.has(id)) overlap += 1;
    }
    if (overlap < previousExportIds.size * 0.5) return false;
  }

  return true;
}
