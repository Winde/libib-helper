import { normalizeCollectionItems, primaryCreator, titleSortKey } from './collection';
import {
  cacheToCsv,
  csvRecords,
} from './backupCsv';
import { isCleanExport, reconcileRecords } from './backupMatch';
import { getCache, type CacheHandle, type CachedItem } from './cache';
import {
  exportCollectionCsv,
  getItemPage,
  getLibraries,
  LibibError,
  type CollectionCsvExport,
  type ItemPage,
  type LibibLibrary,
  type LibibSession,
} from './libib';
import { isPlaceholderCoverUrl } from './coverFilters';

export type BackupSource = 'libib' | 'cache';

export interface BackupProgress {
  phase: 'libraries' | 'export' | 'covers' | 'snapshot' | 'done';
  libraryIndex: number;
  libraryCount: number;
  library?: string;
  detail?: string;
}

export interface BackupCoverStats {
  copied: number;
  missing: number;
}

export interface BackupLibraryResult {
  id: number;
  title: string;
  source: BackupSource;
  rows: number;
  clean: boolean;
  csv: string;
  items: string;
  covers: BackupCoverStats;
  purged: number;
  warning?: string;
  error?: string;
}

export interface BackupResult {
  directory: string;
  manifestUri: string;
  createdAt: number;
  libraries: BackupLibraryResult[];
  totals: { libraries: number; rows: number; covers: number; missing: number };
}

export interface BackupFs {
  ensureDir(...parts: string[]): Promise<string>;
  writeText(dirUri: string, name: string, text: string): Promise<string>;
  copyFile(sourceUri: string, dirUri: string, name: string): Promise<string>;
  remove(uri: string): Promise<void>;
}

export interface BackupDeps {
  cache: CacheHandle;
  fs: BackupFs;
  exportCsv(session: LibibSession, libraryId: number): Promise<CollectionCsvExport>;
  fetchLibraries(session: LibibSession): Promise<LibibLibrary[]>;
  fetchPage(session: LibibSession, libraryId: number, offset: number): Promise<ItemPage>;
  downloadCover(url: string, dirUri: string, name: string): Promise<string | null>;
  now(): number;
}

export interface BackupOptions {
  libraries?: LibibLibrary[];
  includeCovers?: boolean;
  onProgress?: (progress: BackupProgress) => void;
  deps?: BackupDeps;
}

function safeName(value: string): string {
  const cleaned = value
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return (cleaned || 'collection').slice(0, 60);
}

function extensionOf(uri: string): string {
  return uri.match(/\.(jpe?g|png|webp|gif|avif)(?:\?|$)/i)?.[0]?.replace('jpeg', 'jpg') ?? '.jpg';
}

/** Stable, filesystem-safe name for a cached cover URL. */
export function coverFileName(url: string): string {
  let hash = 2166136261;
  for (let index = 0; index < url.length; index += 1) {
    hash ^= url.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const extension = url.match(/\.(jpe?g|png|webp|gif|avif)(?:\?|$)/i)?.[1] ?? 'jpg';
  return `${(hash >>> 0).toString(16)}.${extension.toLowerCase().replace('jpeg', 'jpg')}`;
}

async function expoFileSystem(): Promise<BackupFs> {
  const { Directory, File, Paths } = await import('expo-file-system');

  return {
    async ensureDir(...parts) {
      let current = Paths.document;
      for (const part of parts) {
        const next = new Directory(current, part);
        if (!next.exists) next.create();
        current = next;
      }
      return current.uri;
    },

    async writeText(dirUri, name, text) {
      const directory = new Directory(dirUri);
      const file = new File(directory, name);
      if (!file.exists) file.create();
      await file.write(text);
      return file.uri;
    },

    async copyFile(sourceUri, dirUri, name) {
      const source = new File(sourceUri);
      const destination = new File(new Directory(dirUri), name);
      if (destination.exists) destination.delete();
      await source.copy(destination);
      return destination.uri;
    },

    async remove(uri) {
      const file = new File(uri);
      if (file.exists) file.delete();
    },
  };
}

async function expoDownloadCover(
  url: string,
  dirUri: string,
  name: string,
): Promise<string | null> {
  if (url.startsWith('data:') || isPlaceholderCoverUrl(url)) return null;
  const { Directory, File } = await import('expo-file-system');
  const destination = new File(new Directory(dirUri), name);
  if (destination.exists) return destination.uri;
  try {
    const file = await File.downloadFileAsync(url, destination);
    return file.uri;
  } catch {
    return null;
  }
}

async function defaultDeps(): Promise<BackupDeps> {
  const cache = await getCache();
  return {
    cache,
    fs: await expoFileSystem(),
    exportCsv: exportCollectionCsv,
    fetchLibraries: getLibraries,
    fetchPage: (session, libraryId, offset) =>
      getItemPage(session, libraryId, offset, 'title_sort_key'),
    downloadCover: expoDownloadCover,
    now: () => Date.now(),
  };
}

interface CoverIndex {
  byIsbn: Map<string, CachedItem>;
  byUpc: Map<string, CachedItem>;
  byTitleCreator: Map<string, CachedItem>;
  byTitle: Map<string, CachedItem>;
}

function digits(value: string | undefined): string {
  return (value ?? '').replace(/[^0-9Xx]/g, '').toUpperCase();
}

function coverIndex(items: readonly CachedItem[]): CoverIndex {
  const byIsbn = new Map<string, CachedItem>();
  const byUpc = new Map<string, CachedItem>();
  const byTitleCreator = new Map<string, CachedItem>();
  const byTitle = new Map<string, CachedItem>();

  for (const item of items) {
    if (item.isbn13) byIsbn.set(digits(item.isbn13), item);
    if (item.upc) byUpc.set(digits(item.upc), item);
    byTitleCreator.set(
      `${titleSortKey(item.title)}|${primaryCreator(item.creators).toLowerCase()}`,
      item,
    );
    if (!byTitle.has(titleSortKey(item.title))) byTitle.set(titleSortKey(item.title), item);
  }

  return { byIsbn, byUpc, byTitleCreator, byTitle };
}

function coverTarget(
  index: CoverIndex,
  item: Pick<CachedItem, 'title' | 'creators' | 'isbn13' | 'upc'>,
): CachedItem | undefined {
  return (
    index.byIsbn.get(digits(item.isbn13)) ??
    index.byUpc.get(digits(item.upc)) ??
    index.byTitleCreator.get(
      `${titleSortKey(item.title)}|${primaryCreator(item.creators).toLowerCase()}`,
    ) ??
    index.byTitle.get(titleSortKey(item.title))
  );
}

/**
 * One metadata pass, only when the cache still has rows without a cover. It
 * never downloads a cover that is already cached, and it does not insert API
 * rows: it only attaches the cover to the row the CSV reconciled.
 */
async function fillMissingCovers(
  session: LibibSession,
  library: LibibLibrary,
  deps: BackupDeps,
  coverDir: string,
): Promise<void> {
  let offset = 0;

  for (let page = 0; page < 200; page += 1) {
    const result = await deps.fetchPage(session, library.id, offset);
    if (!result.items.length) break;

    const apiItems = normalizeCollectionItems(result.items);
    const index = coverIndex(deps.cache.items(library.id));
    const pending = apiItems.filter((item) => item.coverUrl);

    for (const item of pending) {
      const target = coverTarget(index, item);
      if (!target || target.coverPath) continue;
      // Mark the target immediately so a duplicate API row cannot download it twice.
      target.coverPath = 'pending';
      const path = await deps.downloadCover(
        item.coverUrl as string,
        coverDir,
        coverFileName(item.coverUrl as string),
      );
      if (path) await deps.cache.setCoverPath(library.id, target.id, path);
      else target.coverPath = undefined;
    }

    const next =
      result.nextOffset !== undefined && result.nextOffset > offset
        ? result.nextOffset
        : offset + result.items.length;
    if (result.limit !== undefined && result.limit > 0 && result.items.length < result.limit) break;
    if (next <= offset) break;
    offset = next;
  }
}

/**
 * Backs up every known collection. A clean Libib CSV is authoritative and may
 * purge rows already mapped to an export id; a failed or suspicious export
 * falls back to the cache and never purges.
 */
export async function createBackup(
  session: LibibSession,
  options: BackupOptions = {},
): Promise<BackupResult> {
  const deps = options.deps ?? (await defaultDeps());
  const includeCovers = options.includeCovers ?? true;
  const progress = (value: BackupProgress) => options.onProgress?.(value);

  let libraries = options.libraries ?? [];
  progress({ phase: 'libraries', libraryIndex: 0, libraryCount: libraries.length });
  try {
    const fresh = await deps.fetchLibraries(session);
    if (fresh.length) libraries = fresh;
  } catch {
    // Offline, deleted account, or an expired session: use the known list.
  }

  if (!libraries.length) {
    throw new LibibError('No collections to back up.');
  }

  const createdAt = deps.now();
  const stamp = new Date(createdAt)
    .toISOString()
    .replace(/[:.]/g, '-')
    .replace('T', '-')
    .slice(0, 19);
  const root = await deps.fs.ensureDir('backups', stamp);
  const coversRoot = await deps.fs.ensureDir('backups', stamp, 'covers');
  const coverDir = await deps.fs.ensureDir('covers');

  const results: BackupLibraryResult[] = [];

  for (const [index, library] of libraries.entries()) {
    const base = { libraryIndex: index, libraryCount: libraries.length, library: library.title };
    progress({ ...base, phase: 'export' });

    let source: BackupSource = 'cache';
    let csv = '';
    let clean = false;
    let warning: string | undefined;
    let error: string | undefined;
    let purged = 0;
    let rows = 0;

    try {
      const exported = await deps.exportCsv(session, library.id);
      csv = exported.csv;
      source = 'libib';
      const records = csvRecords(csv);
      rows = records.length;
      const previous = deps.cache.snapshot(library.id);
      const previousExportIds = new Set(
        deps.cache
          .items(library.id)
          .map((item) => item.exportId)
          .filter((id): id is string => Boolean(id)),
      );
      clean = isCleanExport(
        records,
        library.title,
        previous.lastExportCount,
        library.unique_count,
        previousExportIds,
      );

      if (clean) {
        const reconciled = reconcileRecords(
          library.id,
          deps.cache.items(library.id),
          records,
          deps.now(),
        );
        await deps.cache.upsertItems(library.id, reconciled.items);
        const removed = await deps.cache.purge(library.id, reconciled.presentExportIds);
        purged = removed.length;
        await Promise.all(
          removed
            .filter((item) => item.coverPath)
            .map((item) => deps.fs.remove(item.coverPath as string).catch(() => undefined)),
        );
        await deps.cache.setExportState(library.id, deps.now(), records.length);
      } else {
        warning = 'Export looked incomplete; the cache was kept as-is.';
      }
    } catch (cause) {
      source = 'cache';
      error = cause instanceof Error ? cause.message : 'Libib export failed.';
      csv = cacheToCsv(deps.cache.items(library.id), library.title);
      rows = deps.cache.count(library.id);
    }

    if (source === 'cache' && !csv) {
      csv = cacheToCsv(deps.cache.items(library.id), library.title);
      rows = deps.cache.count(library.id);
    }
    if (source === 'cache' && rows === 0) {
      warning ??= 'Nothing cached for this collection yet.';
    }

    const csvName = `${safeName(library.title)}-${library.id}.csv`;
    await deps.fs.writeText(root, csvName, csv);

    if (includeCovers && source === 'libib') {
      const missing = deps.cache.items(library.id).filter((item) => !item.coverPath).length;
      if (missing > 0) {
        progress({ ...base, phase: 'covers', detail: `${missing} without a cover` });
        try {
          await fillMissingCovers(session, library, deps, coverDir);
        } catch {
          warning ??= 'Some covers could not be checked.';
        }
      }
    }

    progress({ ...base, phase: 'snapshot' });
    const items = deps.cache.items(library.id);
    const coverFiles: Record<string, string> = {};
    let copied = 0;
    let missing = 0;

    for (const item of items) {
      if (!item.coverPath || item.coverPath === 'pending') {
        missing += 1;
        continue;
      }
      const name = `${safeName(item.exportId ?? item.id)}${extensionOf(item.coverPath)}`;
      try {
        await deps.fs.copyFile(item.coverPath, coversRoot, name);
        coverFiles[item.id] = `covers/${name}`;
        copied += 1;
      } catch {
        missing += 1;
      }
    }

    const json = items.map((item) => ({
      ...item,
      coverPath: undefined,
      coverFile: coverFiles[item.id],
    }));
    const itemsName = `${safeName(library.title)}-${library.id}.json`;
    await deps.fs.writeText(root, itemsName, JSON.stringify(json, null, 2));

    results.push({
      id: library.id,
      title: library.title,
      source,
      rows,
      clean,
      csv: csvName,
      items: itemsName,
      covers: { copied, missing },
      purged,
      warning,
      error,
    });
  }

  const manifest = {
    format: 'libib-helper-backup',
    version: 1,
    createdAt: new Date(createdAt).toISOString(),
    libraries: results,
    totals: {
      libraries: results.length,
      rows: results.reduce((total, entry) => total + entry.rows, 0),
      covers: results.reduce((total, entry) => total + entry.covers.copied, 0),
      missing: results.reduce((total, entry) => total + entry.covers.missing, 0),
    },
  };

  const manifestUri = await deps.fs.writeText(
    root,
    'manifest.json',
    JSON.stringify(manifest, null, 2),
  );

  progress({ phase: 'done', libraryIndex: libraries.length, libraryCount: libraries.length });

  return {
    directory: root,
    manifestUri,
    createdAt,
    libraries: results,
    totals: manifest.totals,
  };
}
