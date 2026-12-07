import { createCache, MemoryCacheStorage } from '../src/cache';
import { cacheCovers, coverFileName } from '../src/coverCache';
import type { CollectionItem } from '../src/collection';

const files = new Set<string>();

class FakeFile {
  uri: string;

  name: string;

  constructor(directory: { uri: string } | string, name?: string) {
    this.uri = name
      ? `${typeof directory === 'string' ? directory : directory.uri}/${name}`
      : String(directory);
    this.name = name ?? '';
  }

  get exists(): boolean {
    return files.has(this.uri);
  }

  delete(): void {
    files.delete(this.uri);
  }

  static downloadFileAsync = jest.fn(async (_url: string, destination: FakeFile) => {
    files.add(destination.uri);
    return destination;
  });
}

class FakeDirectory {
  uri: string;

  name: string;

  exists = true;

  constructor(parent: string | { uri: string }, name: string) {
    this.uri = `${typeof parent === 'string' ? parent : parent.uri}/${name}`;
    this.name = name;
  }

  create(): void {}
}

jest.doMock('expo-file-system', () => ({
  File: FakeFile,
  Directory: FakeDirectory,
  Paths: { document: 'file:///doc' },
}));

function item(
  overrides: Partial<CollectionItem> & Pick<CollectionItem, 'id'>,
): CollectionItem {
  return {
    title: 'Title',
    creators: '',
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

beforeEach(() => {
  files.clear();
  FakeFile.downloadFileAsync.mockClear();
});

describe('coverFileName', () => {
  it('is stable and keeps an image extension', () => {
    expect(coverFileName('https://example.com/a.jpg')).toBe(
      coverFileName('https://example.com/a.jpg'),
    );
    expect(coverFileName('https://example.com/a.jpeg')).toMatch(/\.jpg$/);
    expect(coverFileName('https://example.com/a')).toMatch(/\.jpg$/);
  });
});

describe('cacheCovers', () => {
  it('downloads only covers that are not stored yet', async () => {
    const cache = createCache(new MemoryCacheStorage());
    await cache.load();
    const fresh = item({
      id: 'fresh',
      title: 'Fresh',
      coverUrl: 'https://example.com/fresh.jpg',
    });
    const stored = item({
      id: 'stored',
      title: 'Stored',
      coverUrl: 'https://example.com/stored.jpg',
    });
    const missing = item({ id: 'missing', title: 'Missing' });
    const data = item({
      id: 'data',
      title: 'Data',
      coverUrl: 'data:image/png;base64,abc',
    });
    await cache.upsertPage(9, [fresh, stored, missing, data]);
    await cache.setCoverPath(9, 'stored', 'file:///doc/covers/stored.jpg');

    await cacheCovers(cache, 9, [fresh, stored, missing, data]);

    expect(FakeFile.downloadFileAsync).toHaveBeenCalledTimes(1);
    expect(FakeFile.downloadFileAsync).toHaveBeenCalledWith(
      'https://example.com/fresh.jpg',
      expect.objectContaining({ uri: expect.stringMatching(/^file:\/\/\/doc\/covers\/.+\.jpg$/) }),
    );
    expect(cache.items(9).find((entry) => entry.id === 'fresh')?.coverPath).toMatch(
      /^file:\/\/\/doc\/covers\//,
    );

    await cacheCovers(cache, 9, [fresh]);
    expect(FakeFile.downloadFileAsync).toHaveBeenCalledTimes(1);
  });

  it('downloads a fresh file when the remote cover URL changes', async () => {
    const cache = createCache(new MemoryCacheStorage());
    await cache.load();
    const oldUrl = 'https://example.com/old.jpg';
    const newUrl = 'https://example.com/new.jpg';
    const oldPath = 'file:///doc/covers/old.jpg';
    files.add(oldPath);
    const before = item({ id: '1', title: 'Book', coverUrl: oldUrl });
    await cache.upsertPage(9, [before]);
    await cache.setCoverPath(9, '1', oldPath, oldUrl);

    const after = item({ id: '1', title: 'Book', coverUrl: newUrl });
    await cache.upsertPage(9, [after]);
    await cacheCovers(cache, 9, [after]);

    expect(FakeFile.downloadFileAsync).toHaveBeenCalledWith(
      newUrl,
      expect.objectContaining({ uri: expect.not.stringContaining('old.jpg') }),
    );
    const row = cache.items(9)[0];
    expect(row.coverSource).toBe(newUrl);
    expect(row.coverPath).not.toBe(oldPath);
    expect(files.has(oldPath)).toBe(false);
  });

  it('does nothing when the page has no usable covers', async () => {
    const cache = createCache(new MemoryCacheStorage());
    await cache.load();
    const data = item({ id: 'data', coverUrl: 'data:image/png;base64,abc' });
    await cache.upsertPage(9, [data]);

    await cacheCovers(cache, 9, [data]);

    expect(FakeFile.downloadFileAsync).not.toHaveBeenCalled();
  });
});
