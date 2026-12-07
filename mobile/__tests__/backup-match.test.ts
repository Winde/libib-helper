import { isCleanExport, reconcileRecords } from '../src/backupMatch';
import type { CachedItem } from '../src/cache';
import type { ExportRecord } from '../src/backupCsv';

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

function record(overrides: Partial<ExportRecord>): ExportRecord {
  return {
    id: 'export-1',
    item_type: 'book',
    title: 'Title',
    creators: 'Creator',
    collection: 'Rol',
    ean_isbn13: '',
    upc_isbn10: '',
    ...overrides,
  };
}

describe('isCleanExport', () => {
  it('accepts a normal export for the same collection', () => {
    expect(isCleanExport([record({}), record({ id: 'export-2' })], 'Rol', 2, 2)).toBe(true);
  });

  it('rejects an empty export when the collection has items', () => {
    expect(isCleanExport([], 'Rol', 0, 12)).toBe(false);
    expect(isCleanExport([], 'Rol', 0, 0)).toBe(true);
  });

  it('rejects missing or duplicated ids', () => {
    expect(isCleanExport([record({ id: '' })], 'Rol', 1, 1)).toBe(false);
    expect(
      isCleanExport([record({}), record({ id: 'export-1' })], 'Rol', 2, 2),
    ).toBe(false);
  });

  it('rejects a collection-name mismatch', () => {
    expect(isCleanExport([record({ collection: 'Board Games' })], 'Rol', 1, 1)).toBe(false);
    expect(isCleanExport([record({ collection: 'Rol' })], 'Rol', 1, 1)).toBe(true);
  });

  it('rejects an implausible drop since the last clean export', () => {
    const many = Array.from({ length: 4 }, (_, index) =>
      record({ id: `export-${index}` }),
    );
    expect(isCleanExport(many, 'Rol', 100, 100)).toBe(false);
    expect(isCleanExport(many, 'Rol', 8, 8)).toBe(true);
  });

  it('rejects a same-size export when the id scheme changed', () => {
    const previousIds = new Set(
      Array.from({ length: 10 }, (_, index) => `old-${index}`),
    );
    const records = Array.from({ length: 10 }, (_, index) =>
      record({ id: `new-${index}` }),
    );
    expect(isCleanExport(records, 'Rol', 10, 10, previousIds)).toBe(false);
    expect(
      isCleanExport(records, 'Rol', 10, 10, new Set(['new-0', 'new-1'])),
    ).toBe(true);
  });
});

describe('reconcileRecords', () => {
  it('updates a row matched by export id and keeps its cover', () => {
    const item = cached({
      id: 'api-1',
      exportId: 'export-1',
      title: 'Old title',
      coverPath: 'file:///cover.jpg',
      coverUrl: 'https://example.com/cover.jpg',
    });

    const result = reconcileRecords(
      9,
      [item],
      [record({ title: 'New title', ean_isbn13: '9780306406157' })],
      500,
    );

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: 'api-1',
      apiId: 'api-1',
      exportId: 'export-1',
      title: 'New title',
      isbn13: '9780306406157',
      coverPath: 'file:///cover.jpg',
      lastSeenAt: 500,
    });
    expect(result).toMatchObject({ matched: 1, added: 0 });
  });

  it('matches by ISBN, then UPC, then a unique title', () => {
    const byIsbn = cached({ id: 'isbn-row', isbn13: '9780306406157' });
    const byUpc = cached({ id: 'upc-row', upc: '856934004214' });
    const byTitle = cached({ id: 'title-row', title: 'Unique', creators: 'Someone' });

    const result = reconcileRecords(
      9,
      [byIsbn, byUpc, byTitle],
      [
        record({ id: 'e-isbn', ean_isbn13: '978-0-306-40615-7' }),
        record({ id: 'e-upc', upc_isbn10: '856934004214' }),
        record({ id: 'e-title', title: 'Unique', creators: 'Someone else' }),
      ],
      1,
    );

    expect(result.items.map((entry) => entry.id).sort()).toEqual([
      'isbn-row',
      'title-row',
      'upc-row',
    ]);
    expect(result.matched).toBe(3);
  });

  it('adds a csv row when two cache rows share a title', () => {
    const first = cached({ id: 'a', title: 'Etherfields', creators: 'A' });
    const second = cached({ id: 'b', title: 'Etherfields', creators: 'B' });

    const result = reconcileRecords(
      9,
      [first, second],
      [record({ id: 'ether', title: 'Etherfields', creators: 'C' })],
      1,
    );

    expect(result.added).toBe(1);
    expect(result.items[0]).toMatchObject({ id: 'csv:ether', exportId: 'ether' });
    expect(result.presentExportIds).toEqual(new Set(['ether']));
  });

  it('ignores duplicate csv ids and keeps the first mapping', () => {
    const result = reconcileRecords(
      9,
      [],
      [record({ id: 'same', title: 'First' }), record({ id: 'same', title: 'Second' })],
      1,
    );

    expect(result.added).toBe(1);
    expect(result.items[0].title).toBe('First');
  });
});
