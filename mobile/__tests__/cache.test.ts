import {
  createCache,
  getCache,
  MemoryCacheStorage,
  setCacheStorageForTests,
  type CachedItem,
} from '../src/cache';
import type { CollectionItem } from '../src/collection';

function item(overrides: Partial<CollectionItem> & Pick<CollectionItem, 'id'>): CollectionItem {
  return {
    title: 'Title',
    creators: 'Creator',
    publisher: '',
    language: '',
    year: '',
    tags: [],
    group: '',
    coverUrl: undefined,
    itemType: 'book',
    description: '',
    notes: '',
    isbn13: '',
    upc: '',
    players: '',
    playTime: '',
    ageGroup: '',
    ...overrides,
  };
}

const alpha = item({
  id: '1',
  title: 'The Alpha',
  creators: 'Zed Author',
  year: '2020',
  addedAt: 1_000,
});
const beta = item({
  id: '2',
  title: 'Beta',
  creators: 'Amy Author',
  year: '2010',
  addedAt: 3_000,
});
const gamma = item({
  id: '3',
  title: 'Gamma',
  creators: 'Amy Author',
  year: '2015',
  addedAt: 2_000,
});

describe('cache', () => {
  it('starts empty and loads persisted rows', async () => {
    const storage = new MemoryCacheStorage();
    const first = createCache(storage);
    await first.load();
    expect(first.count(9)).toBe(0);

    await first.upsertPage(9, [alpha, beta]);
    expect(storage.writes).toBe(1);

    const second = createCache(storage);
    await second.load();
    expect(second.count(9)).toBe(2);
    expect(second.items(9).map((entry) => entry.id).sort()).toEqual(['1', '2']);
  });

  it('resets instead of throwing on corrupt storage', async () => {
    const storage = new MemoryCacheStorage();
    storage.text = '{not json';
    const cache = createCache(storage);
    await cache.load();
    expect(cache.count(9)).toBe(0);
  });

  it('merges a page and keeps export ids and cover paths', async () => {
    const storage = new MemoryCacheStorage();
    const cache = createCache(storage);
    await cache.load();

    await cache.upsertPage(9, [alpha, beta], 100);
    await cache.setExportId(9, '1', 'export-alpha');
    await cache.setCoverPath(9, '1', 'file:///covers/alpha.jpg');

    await cache.upsertPage(9, [{ ...alpha, title: 'Alpha revised' }], 200);

    const [row] = cache.items(9).filter((entry) => entry.id === '1');
    expect(row).toMatchObject({
      title: 'Alpha revised',
      exportId: 'export-alpha',
      coverPath: 'file:///covers/alpha.jpg',
      lastSeenAt: 200,
    });
  });

  it('hides a saved cover when Libib serves a different one', async () => {
    const cache = createCache(new MemoryCacheStorage());
    await cache.load();
    await cache.upsertPage(9, [
      { ...alpha, coverUrl: 'https://example.com/old.jpg' },
    ]);
    await cache.setCoverPath(
      9,
      '1',
      'file:///covers/old.jpg',
      'https://example.com/old.jpg',
    );

    await cache.upsertPage(9, [
      { ...alpha, coverUrl: 'https://example.com/new.jpg' },
    ]);

    const [row] = cache.items(9);
    // The old file stays referenced until cacheCovers can replace and delete it.
    expect(row.coverPath).toBe('file:///covers/old.jpg');
    expect(row.coverSource).toBe('https://example.com/old.jpg');
    expect(cache.page(9, 'title', 0, 1)[0].coverUrl).toBe('https://example.com/new.jpg');
  });

  it('keeps a saved cover when only the cache version changes', async () => {
    const cache = createCache(new MemoryCacheStorage());
    await cache.load();
    await cache.upsertPage(9, [
      { ...alpha, coverUrl: 'https://example.com/cover.jpg?x=1' },
    ]);
    await cache.setCoverPath(
      9,
      '1',
      'file:///covers/cover.jpg',
      'https://example.com/cover.jpg?x=1',
    );

    await cache.upsertPage(9, [
      { ...alpha, coverUrl: 'https://example.com/cover.jpg?x=1&libibv=42' },
    ]);

    const [row] = cache.items(9);
    expect(row.coverPath).toBe('file:///covers/cover.jpg');
  });

  it('clears saved covers for one item or a whole library', async () => {
    const cache = createCache(new MemoryCacheStorage());
    await cache.load();
    await cache.upsertPage(9, [alpha, beta]);
    await cache.setCoverPath(9, '1', 'file:///covers/alpha.jpg', 'https://example.com/a.jpg');
    await cache.setCoverPath(9, '2', 'file:///covers/beta.jpg', 'https://example.com/b.jpg');

    await expect(cache.clearCoverPath(9, '1')).resolves.toBe('file:///covers/alpha.jpg');
    expect(cache.items(9).find((entry) => entry.id === '1')?.coverPath).toBeUndefined();

    await expect(cache.clearCoverPaths(9)).resolves.toEqual(['file:///covers/beta.jpg']);
    expect(cache.items(9).every((entry) => !entry.coverPath)).toBe(true);
  });

  it('pages by title, creator, recency and year', async () => {
    const cache = createCache(new MemoryCacheStorage());
    await cache.load();
    await cache.upsertPage(9, [alpha, beta, gamma]);

    expect(cache.page(9, 'title', 0, 10).map((entry) => entry.id)).toEqual(['1', '2', '3']);
    expect(cache.page(9, 'creator', 0, 10).map((entry) => entry.id)).toEqual(['2', '3', '1']);
    expect(cache.page(9, 'recent', 0, 10).map((entry) => entry.id)).toEqual(['2', '3', '1']);
    expect(cache.page(9, 'year', 0, 10).map((entry) => entry.id)).toEqual(['2', '3', '1']);
    expect(cache.page(9, 'title', 1, 1).map((entry) => entry.id)).toEqual(['2']);
  });

  it('serves a local cover path as the display URL', async () => {
    const cache = createCache(new MemoryCacheStorage());
    await cache.load();
    await cache.upsertPage(9, [
      { ...alpha, coverUrl: 'https://example.com/alpha.jpg' },
    ]);
    await cache.setCoverPath(9, '1', 'file:///covers/alpha.jpg');

    expect(cache.page(9, 'title', 0, 1)[0].coverUrl).toBe('file:///covers/alpha.jpg');
  });

  it('purges only rows already mapped to an export id and absent now', async () => {
    const cache = createCache(new MemoryCacheStorage());
    await cache.load();
    await cache.upsertPage(9, [
      { ...alpha, id: 'mapped-gone' },
      { ...beta, id: 'mapped-present' },
      { ...gamma, id: 'never-exported' },
    ]);
    await cache.setExportId(9, 'mapped-gone', 'gone');
    await cache.setExportId(9, 'mapped-present', 'present');

    const removed = await cache.purge(9, new Set(['present']));

    expect(removed.map((entry) => entry.id)).toEqual(['mapped-gone']);
    expect(cache.items(9).map((entry) => entry.id).sort()).toEqual([
      'mapped-present',
      'never-exported',
    ]);
  });

  it('records export state and exposes all libraries', async () => {
    const cache = createCache(new MemoryCacheStorage());
    await cache.load();
    await cache.upsertPage(9, [alpha]);
    await cache.upsertPage(10, [beta]);
    await cache.setExportState(9, 123, 1);

    expect(cache.snapshot(9)).toMatchObject({ lastExportAt: 123, lastExportCount: 1 });
    expect(cache.allItems()).toHaveLength(2);
  });

  it('replaces rows through upsertItems', async () => {
    const cache = createCache(new MemoryCacheStorage());
    await cache.load();
    const exported: CachedItem = {
      ...alpha,
      libraryId: 9,
      apiId: 'csv:alpha',
      exportId: 'alpha',
      lastSeenAt: 1,
    };
    await cache.upsertItems(9, [exported]);
    expect(cache.items(9)).toEqual([exported]);
  });

  it('loads once through getCache with injected storage', async () => {
    const storage = new MemoryCacheStorage();
    setCacheStorageForTests(storage);
    const cache = await getCache();
    await cache.upsertPage(9, [alpha]);

    const again = await getCache();
    expect(again.count(9)).toBe(1);
    setCacheStorageForTests(null);
  });
});
