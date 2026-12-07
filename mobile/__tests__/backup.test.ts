import { createBackup, coverFileName, type BackupDeps, type BackupFs } from '../src/backup';
import { createCache, MemoryCacheStorage, type CachedItem } from '../src/cache';
import type { LibibLibrary, LibibSession } from '../src/libib';

const session: LibibSession = { token: 't', accountId: 1, userId: 2, cookie: 'c' };
const library: LibibLibrary = { id: 9, title: 'Rol', unique_count: 2 };

class FakeFs implements BackupFs {
  dirs = new Set<string>();

  files = new Map<string, string>();

  copied = new Map<string, string>();

  removed: string[] = [];

  async ensureDir(...parts: string[]): Promise<string> {
    const uri = `file:/${parts.join('/')}`;
    this.dirs.add(uri);
    return uri;
  }

  async writeText(dirUri: string, name: string, text: string): Promise<string> {
    const uri = `${dirUri}/${name}`;
    this.files.set(uri, text);
    return uri;
  }

  async copyFile(sourceUri: string, dirUri: string, name: string): Promise<string> {
    const uri = `${dirUri}/${name}`;
    this.copied.set(uri, sourceUri);
    return uri;
  }

  async remove(uri: string): Promise<void> {
    this.removed.push(uri);
  }
}

function cached(overrides: Partial<CachedItem> & Pick<CachedItem, 'id'>): CachedItem {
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
    libraryId: 9,
    apiId: overrides.id,
    lastSeenAt: 1,
    ...overrides,
  };
}

async function setup(seed: CachedItem[]) {
  const storage = new MemoryCacheStorage();
  const cache = createCache(storage);
  await cache.load();
  if (seed.length) await cache.upsertItems(9, seed);
  return { cache, storage };
}

function deps(cache: Awaited<ReturnType<typeof setup>>['cache'], fs: FakeFs): BackupDeps {
  return {
    cache,
    fs,
    exportCsv: jest.fn(async () => ({
      csv:
        'id,item_type,title,creators,collection,ean_isbn13,upc_isbn10,added\n' +
        'a,book,A,Author,Rol,9780306406157,,2026-01-01\n' +
        'b,book,B,Author,Rol,,,2026-01-02\n',
      filename: 'rol.csv',
    })),
    fetchLibraries: jest.fn(async () => [library]),
    fetchPage: jest.fn(async () => ({ items: [], limit: 50 })),
    downloadCover: jest.fn(async () => 'file:///covers/b.jpg'),
    now: () => 1_000,
  };
}

describe('coverFileName', () => {
  it('is stable per URL and keeps an image extension', () => {
    expect(coverFileName('https://example.com/a.jpg')).toBe(
      coverFileName('https://example.com/a.jpg'),
    );
    expect(coverFileName('https://example.com/a.jpeg')).toMatch(/\.jpg$/);
    expect(coverFileName('https://example.com/a')).toMatch(/\.jpg$/);
    expect(coverFileName('https://example.com/a.jpg')).not.toBe(
      coverFileName('https://example.com/b.jpg'),
    );
  });
});

describe('createBackup', () => {
  it('writes an authoritative snapshot, purges confirmed rows and fills only missing covers', async () => {
    const { cache } = await setup([
      cached({
        id: 'api-a',
        exportId: 'old-a',
        title: 'A',
        isbn13: '9780306406157',
        coverPath: 'file:///covers/a.jpg',
      }),
      cached({ id: 'api-gone', exportId: 'gone', title: 'Gone', coverPath: 'file:///covers/gone.jpg' }),
    ]);
    const fs = new FakeFs();
    const base = deps(cache, fs);
    base.fetchPage = jest.fn(async () => ({
      items: [
        {
          id: 'raw-b',
          title: 'B',
          creators: 'Author',
          image: 'b-hash.jpg',
          item_type: 'book',
        },
      ],
      limit: 50,
    }));

    const result = await createBackup(session, {
      libraries: [library],
      deps: base,
    });

    expect(result.libraries[0]).toMatchObject({
      source: 'libib',
      rows: 2,
      clean: true,
      purged: 1,
      covers: { copied: 2, missing: 0 },
    });
    expect(result.totals).toEqual({ libraries: 1, rows: 2, covers: 2, missing: 0 });
    expect(fs.removed).toEqual(['file:///covers/gone.jpg']);

    const manifest = JSON.parse(
      fs.files.get('file:/backups/1970-01-01-00-00-01/manifest.json') as string,
    );
    expect(manifest).toMatchObject({ format: 'libib-helper-backup', version: 1 });
    expect(manifest.libraries[0].source).toBe('libib');

    const itemsJson = JSON.parse(
      fs.files.get('file:/backups/1970-01-01-00-00-01/Rol-9.json') as string,
    );
    expect(itemsJson).toHaveLength(2);
    expect(itemsJson.map((entry: { id: string }) => entry.id).sort()).toEqual([
      'api-a',
      'csv:b',
    ]);
    expect(itemsJson.every((entry: { coverFile?: string }) => entry.coverFile)).toBe(true);
    expect(base.downloadCover).toHaveBeenCalledTimes(1);
    expect(base.downloadCover).toHaveBeenCalledWith(
      expect.stringContaining('cloudfront'),
      'file:/covers',
      expect.stringMatching(/\.jpg$/),
    );
  });

  it('falls back to the cache without purging when Libib is unavailable', async () => {
    const { cache } = await setup([
      cached({ id: 'api-a', title: 'A', coverPath: 'file:///covers/a.jpg' }),
      cached({ id: 'api-b', title: 'B' }),
    ]);
    const fs = new FakeFs();
    const base = deps(cache, fs);
    base.exportCsv = jest.fn(async () => {
      throw new Error('offline');
    });
    base.fetchLibraries = jest.fn(async () => {
      throw new Error('offline');
    });

    const result = await createBackup(session, { libraries: [library], deps: base });

    expect(result.libraries[0]).toMatchObject({
      source: 'cache',
      rows: 2,
      clean: false,
      purged: 0,
      covers: { copied: 1, missing: 1 },
      error: 'offline',
    });
    expect(base.fetchPage).not.toHaveBeenCalled();
    expect(fs.removed).toEqual([]);

    const csv = fs.files.get('file:/backups/1970-01-01-00-00-01/Rol-9.csv') as string;
    expect(csv).toContain('id,item_type,title');
    expect(csv).toContain('api-a');
  });

  it('does not purge a suspicious CSV', async () => {
    const { cache } = await setup([
      cached({ id: 'api-a', exportId: 'a', title: 'A', coverPath: 'file:///covers/a.jpg' }),
      cached({ id: 'api-b', exportId: 'b', title: 'B' }),
    ]);
    const fs = new FakeFs();
    const base = deps(cache, fs);
    base.exportCsv = jest.fn(async () => ({
      csv:
        'id,item_type,title,creators,collection,ean_isbn13,upc_isbn10,added\n' +
        'a,book,A,Author,Board Games,,,2026-01-01\n',
      filename: 'wrong.csv',
    }));

    const result = await createBackup(session, { libraries: [library], deps: base });

    expect(result.libraries[0]).toMatchObject({
      source: 'libib',
      clean: false,
      purged: 0,
    });
    expect(result.libraries[0].warning).toContain('incomplete');
    expect(fs.removed).toEqual([]);
    expect(cache.count(9)).toBe(2);
  });

  it('never fetches pages when every cached row already has a cover', async () => {
    const { cache } = await setup([
      cached({
        id: 'api-a',
        exportId: 'a',
        title: 'A',
        isbn13: '9780306406157',
        coverPath: 'file:///covers/a.jpg',
      }),
    ]);
    const fs = new FakeFs();
    const base = deps(cache, fs);
    base.exportCsv = jest.fn(async () => ({
      csv:
        'id,item_type,title,creators,collection,ean_isbn13,upc_isbn10,added\n' +
        'a,book,A,Author,Rol,9780306406157,,2026-01-01\n',
      filename: 'rol.csv',
    }));

    const result = await createBackup(session, { libraries: [library], deps: base });

    expect(result.libraries[0].covers).toEqual({ copied: 1, missing: 0 });
    expect(base.fetchPage).not.toHaveBeenCalled();
    expect(base.downloadCover).not.toHaveBeenCalled();
  });
});
