import { primaryCreator, titleSortKey, type CollectionItem, type SortKey } from './collection';

/**
 * A shelf item plus the bookkeeping the mirror needs. `id` stays the key the
 * UI and Libib API use; `exportId` is the stable id from Libib's CSV export,
 * which is different from the API id and is what a guarded purge keys on.
 */
export interface CachedItem extends CollectionItem {
  libraryId: number;
  apiId: string;
  exportId?: string;
  coverPath?: string;
  lastSeenAt: number;
}

export interface LibraryCache {
  items: Record<string, CachedItem>;
  lastSeenAt?: number;
  lastExportAt?: number;
  lastExportCount?: number;
}

export interface CacheSnapshot {
  items: CachedItem[];
  lastSeenAt?: number;
  lastExportAt?: number;
  lastExportCount?: number;
}

export interface CacheStorage {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

export class MemoryCacheStorage implements CacheStorage {
  text: string | null = null;

  writes = 0;

  async read(): Promise<string | null> {
    return this.text;
  }

  async write(text: string): Promise<void> {
    this.text = text;
    this.writes += 1;
  }
}

interface CacheData {
  version: 1;
  libraries: Record<string, LibraryCache>;
}

export interface Cache {
  page(libraryId: number, sort: SortKey, offset: number, limit: number): CollectionItem[];
  count(libraryId: number): number;
  items(libraryId: number): CachedItem[];
  snapshot(libraryId: number): CacheSnapshot;
  upsertPage(libraryId: number, items: CollectionItem[], now?: number): Promise<void>;
  upsertItems(libraryId: number, items: CachedItem[]): Promise<void>;
  setCoverPath(libraryId: number, itemId: string, path: string | undefined): Promise<void>;
  setCoverPaths(libraryId: number, paths: ReadonlyMap<string, string>): Promise<void>;
  setExportId(libraryId: number, itemId: string, exportId: string | undefined): Promise<void>;
  setExportState(libraryId: number, at: number, count: number): Promise<void>;
  /** Removes rows already mapped to an export id that is no longer present. */
  purge(libraryId: number, presentExportIds: ReadonlySet<string>): Promise<CachedItem[]>;
  allItems(): CachedItem[];
}

const EMPTY_CACHE = (): CacheData => ({ version: 1, libraries: {} });

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function yearNumber(item: CollectionItem): number {
  const parsed = Number.parseInt(item.year, 10);
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

function compareForSort(sort: SortKey): (a: CollectionItem, b: CollectionItem) => number {
  const byTitle = (a: CollectionItem, b: CollectionItem) =>
    compareText(titleSortKey(a.title), titleSortKey(b.title)) || compareText(a.id, b.id);

  switch (sort) {
    case 'creator':
      return (a, b) =>
        compareText(
          primaryCreator(a.creators).toLowerCase(),
          primaryCreator(b.creators).toLowerCase(),
        ) || byTitle(a, b);
    case 'recent':
      return (a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0) || byTitle(a, b);
    case 'year':
      return (a, b) => yearNumber(a) - yearNumber(b) || byTitle(a, b);
    case 'title':
    default:
      return byTitle;
  }
}

function viewItem(item: CachedItem): CollectionItem {
  if (!item.coverPath) return item;
  return { ...item, coverUrl: item.coverPath };
}

function parseCache(text: string | null): CacheData {
  if (!text) return EMPTY_CACHE();
  try {
    const parsed = JSON.parse(text) as Partial<CacheData>;
    if (parsed.version !== 1 || typeof parsed.libraries !== 'object' || !parsed.libraries) {
      return EMPTY_CACHE();
    }
    return { version: 1, libraries: parsed.libraries };
  } catch {
    return EMPTY_CACHE();
  }
}

export function createCache(storage: CacheStorage): CacheHandle {
  let data = EMPTY_CACHE();
  let loaded = false;
  let pending: Promise<void> = Promise.resolve();

  function persist(): Promise<void> {
    const text = JSON.stringify(data);
    pending = pending.then(() => storage.write(text)).catch(() => undefined);
    return pending;
  }

  function existing(libraryId: number): LibraryCache | undefined {
    return data.libraries[String(libraryId)];
  }

  function library(libraryId: number): LibraryCache {
    const key = String(libraryId);
    data.libraries[key] ??= { items: {} };
    return data.libraries[key];
  }

  async function load(): Promise<void> {
    if (loaded) return;
    data = parseCache(await storage.read());
    loaded = true;
  }

  const cache: CacheHandle = {
    load,

    page(libraryId, sort, offset, limit) {
      const items = Object.values(existing(libraryId)?.items ?? {});
      items.sort(compareForSort(sort));
      return items.slice(offset, offset + limit).map(viewItem);
    },

    count(libraryId) {
      return Object.keys(existing(libraryId)?.items ?? {}).length;
    },

    items(libraryId) {
      return Object.values(existing(libraryId)?.items ?? {});
    },

    snapshot(libraryId) {
      const entry = existing(libraryId);
      return {
        items: Object.values(entry?.items ?? {}),
        lastSeenAt: entry?.lastSeenAt,
        lastExportAt: entry?.lastExportAt,
        lastExportCount: entry?.lastExportCount,
      };
    },

    async upsertPage(libraryId, items, now = Date.now()) {
      const entry = library(libraryId);
      for (const item of items) {
        const previous = entry.items[item.id];
        entry.items[item.id] = {
          ...item,
          libraryId,
          apiId: item.id,
          exportId: previous?.exportId,
          coverPath: previous?.coverPath,
          lastSeenAt: now,
        };
      }
      entry.lastSeenAt = now;
      await persist();
    },

    async upsertItems(libraryId, items) {
      const entry = library(libraryId);
      for (const item of items) {
        entry.items[item.id] = { ...item, libraryId, apiId: item.apiId || item.id };
      }
      await persist();
    },

    async setCoverPath(libraryId, itemId, path) {
      const item = library(libraryId).items[itemId];
      if (!item) return;
      item.coverPath = path;
      await persist();
    },

    async setCoverPaths(libraryId, paths) {
      const entry = library(libraryId);
      let changed = false;
      for (const [itemId, path] of paths) {
        const item = entry.items[itemId];
        if (!item) continue;
        item.coverPath = path;
        changed = true;
      }
      if (changed) await persist();
    },

    async setExportId(libraryId, itemId, exportId) {
      const item = library(libraryId).items[itemId];
      if (!item) return;
      item.exportId = exportId;
      await persist();
    },

    async setExportState(libraryId, at, count) {
      const entry = library(libraryId);
      entry.lastExportAt = at;
      entry.lastExportCount = count;
      await persist();
    },

    async purge(libraryId, presentExportIds) {
      const entry = library(libraryId);
      const removed: CachedItem[] = [];
      for (const [key, item] of Object.entries(entry.items)) {
        if (item.exportId && !presentExportIds.has(item.exportId)) {
          removed.push(item);
          delete entry.items[key];
        }
      }
      if (removed.length) await persist();
      return removed;
    },

    allItems() {
      return Object.values(data.libraries).flatMap((entry) => Object.values(entry.items));
    },
  };

  return cache;
}

export interface CacheHandle extends Cache {
  load(): Promise<void>;
}

let instance: Promise<CacheHandle> | null = null;
let testStorage: CacheStorage | null = null;

async function fileStorage(): Promise<CacheStorage> {
  const { File, Paths } = await import('expo-file-system');
  const file = new File(Paths.document, 'libib-cache.json');
  return {
    async read() {
      return file.exists ? file.text() : null;
    },
    async write(text) {
      await file.write(text);
    },
  };
}

/** Test hook: inject memory storage and forget the loaded database. */
export function setCacheStorageForTests(storage: CacheStorage | null): void {
  testStorage = storage;
  instance = null;
}

export function getCache(): Promise<CacheHandle> {
  if (!instance) {
    instance = (async () => {
      const cache = createCache(testStorage ?? (await fileStorage())) as CacheHandle;
      await cache.load();
      return cache;
    })();
  }
  return instance;
}
