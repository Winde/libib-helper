import {
  LIBIB_EXPORT_COLUMNS,
  cacheToCsv,
  csvEscape,
  csvRecords,
  exportRecordToItem,
  itemToExportRecord,
  parseCsv,
  toCsv,
  type ItemWithExport,
} from '../src/backupCsv';

describe('parseCsv', () => {
  it('reads quoted commas, doubled quotes, newlines and a BOM', () => {
    const text =
      '\ufeffid,title,description\r\n' +
      'obnw8pl0an,"Carcassonne, Deluxe","A ""hero"" game\nfor two"\r\n' +
      'gar1pvwbt4,Stormlight,\r\n';

    expect(parseCsv(text)).toEqual([
      ['id', 'title', 'description'],
      ['obnw8pl0an', 'Carcassonne, Deluxe', 'A "hero" game\nfor two'],
      ['gar1pvwbt4', 'Stormlight', ''],
    ]);
  });

  it('does not add a phantom row for a trailing newline', () => {
    expect(parseCsv('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('handles an empty body and bare line endings', () => {
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('a,b\n1,2\n3,4')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });
});

describe('csvRecords', () => {
  it('keys rows by the trimmed header and skips blank lines', () => {
    const records = csvRecords(' id , title\n\n1,Alpha\n2,"Beta, Gamma"\n');
    expect(records).toEqual([
      { id: '1', title: 'Alpha' },
      { id: '2', title: 'Beta, Gamma' },
    ]);
  });

  it('fills missing cells with empty strings', () => {
    expect(csvRecords('id,title,notes\n1,Alpha\n')).toEqual([
      { id: '1', title: 'Alpha', notes: '' },
    ]);
  });
});

describe('csv serialisation', () => {
  it('quotes only fields that need it', () => {
    expect(csvEscape('plain')).toBe('plain');
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('a"b')).toBe('"a""b"');
    expect(csvEscape('a\nb')).toBe('"a\nb"');
    expect(csvEscape(null)).toBe('');
  });

  it('round-trips rows through parseCsv', () => {
    const rows = [
      ['id', 'title', 'notes'],
      ['1', 'Carcassonne, Deluxe', 'Line one\nLine "two"'],
    ];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it('returns an empty string with no rows', () => {
    expect(toCsv([])).toBe('');
  });
});

describe('exportRecordToItem', () => {
  it('maps a board game row', () => {
    const item = exportRecordToItem({
      id: 'obnw8pl0an',
      item_type: 'boardgame',
      title: 'Carcassonne',
      creators: 'Klaus-Jürgen Wrede',
      publisher: 'Devir',
      publish_date: '2000-01-01',
      tags: '["board game", "classic"]',
      group: 'Shelf A',
      description: 'Tile laying',
      notes: 'Signed',
      ean_isbn13: '8436017222593',
      upc_isbn10: '',
      number_of_players: '2-5',
      length: '45',
      age_group: '8+',
      added: '2026-12-04',
    });

    expect(item).toMatchObject({
      exportId: 'obnw8pl0an',
      itemType: 'boardgame',
      title: 'Carcassonne',
      year: '2000',
      tags: ['board game', 'classic'],
      group: 'Shelf A',
      isbn13: '8436017222593',
      upc: '',
      players: '2-5',
      playTime: '45',
      ageGroup: '8+',
    });
    expect(item.addedAt).toBe(Date.parse('2026-12-04'));
  });

  it('maps a book row and splits comma tags', () => {
    const item = exportRecordToItem({
      id: 'abc',
      item_type: 'book',
      title: 'A Book',
      tags: 'rpg, horror',
      ean_isbn13: '9780306406157',
      publish_date: '2024',
    });

    expect(item.itemType).toBe('book');
    expect(item.tags).toEqual(['rpg', 'horror']);
    expect(item.year).toBe('2024');
    expect(item.addedAt).toBeUndefined();
  });

  it('treats an unknown type as other and a missing type as book', () => {
    expect(exportRecordToItem({ id: '1', item_type: 'dvd' }).itemType).toBe('other');
    expect(exportRecordToItem({ id: '1' }).itemType).toBe('book');
  });
});

const cached: ItemWithExport = {
  id: '171840849',
  exportId: 'obnw8pl0an',
  title: 'Carcassonne',
  creators: 'Klaus-Jürgen Wrede',
  publisher: 'Devir',
  language: 'Spanish',
  year: '2000',
  tags: ['board game'],
  group: 'Shelf A',
  coverUrl: 'https://example.com/cover.jpg',
  itemType: 'boardgame',
  description: 'Tile laying',
  notes: 'Signed',
  isbn13: '8436017222593',
  upc: '',
  players: '2-5',
  playTime: '45',
  ageGroup: '8+',
  addedAt: Date.parse('2026-12-04T15:53:39Z'),
};

describe('cache export rows', () => {
  it('fills every Libib column', () => {
    const record = itemToExportRecord(cached, 'Board Games');
    expect(Object.keys(record).sort()).toEqual([...LIBIB_EXPORT_COLUMNS].sort());
    expect(record).toMatchObject({
      id: 'obnw8pl0an',
      collection: 'Board Games',
      ean_isbn13: '8436017222593',
      tags: 'board game',
      added: '2026-12-04',
      copies: '1',
    });
  });

  it('falls back to the API id when there is no export id', () => {
    const record = itemToExportRecord({ ...cached, exportId: undefined }, 'Board Games');
    expect(record.id).toBe('171840849');
  });

  it('writes a readable CSV body with the official header', () => {
    const csv = cacheToCsv([cached], 'Board Games');
    const rows = parseCsv(csv);
    expect(rows[0]).toEqual([...LIBIB_EXPORT_COLUMNS]);
    expect(rows[1][0]).toBe('obnw8pl0an');
    expect(rows[1][1]).toBe('boardgame');
    expect(rows[1][6]).toBe('Board Games');
    expect(rows).toHaveLength(2);
  });
});
