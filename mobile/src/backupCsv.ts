import type { CollectionItem } from './collection';

/**
 * Column order of Libib's "Export Collection Data (csv)" file. The endpoint is
 * undocumented, so this list is the single place to update if Libib adds a
 * column; unknown columns are preserved by readers that key on the header.
 */
export const LIBIB_EXPORT_COLUMNS = [
  'id',
  'item_type',
  'title',
  'creators',
  'first_name',
  'last_name',
  'collection',
  'ean_isbn13',
  'upc_isbn10',
  'description',
  'publisher',
  'publish_date',
  'group',
  'tags',
  'notes',
  'price',
  'length',
  'number_of_discs',
  'number_of_players',
  'age_group',
  'ensemble',
  'aspect_ratio',
  'esrb',
  'rating',
  'review',
  'review_date',
  'status',
  'began',
  'completed',
  'added',
  'copies',
] as const;

export type ExportRecord = Record<string, string>;

export type ExportedItem = Omit<CollectionItem, 'id'> & { exportId: string };

/**
 * RFC 4180 reader. Handles the BOM Excel writes, CRLF/CR/LF rows, quoted
 * commas and newlines, and doubled quotes. A trailing newline does not produce
 * a phantom row.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let index = text.charCodeAt(0) === 0xfeff ? 1 : 0;

  for (; index < text.length; index += 1) {
    const character = text[index];

    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"') {
      quoted = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

/** Parses a CSV body into header-keyed records. Blank lines are ignored. */
export function csvRecords(text: string): ExportRecord[] {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];

  const header = rows[0].map((name) => name.trim());
  const records: ExportRecord[] = [];

  for (const row of rows.slice(1)) {
    if (row.every((cell) => cell === '')) continue;
    const record: ExportRecord = {};
    header.forEach((name, column) => {
      if (name) record[name] = row[column] ?? '';
    });
    records.push(record);
  }

  return records;
}

export function csvEscape(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Serialises rows (header first) with CRLF line endings, as Libib does. */
export function toCsv(rows: readonly (readonly unknown[])[]): string {
  if (rows.length === 0) return '';
  return `${rows.map((row) => row.map(csvEscape).join(',')).join('\r\n')}\r\n`;
}

function yearOf(value: string): string {
  return value.match(/(1[5-9]\d{2}|20\d{2})/)?.[1] ?? '';
}

function tagsOf(value: string): string[] {
  const text = value.trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.map((entry) => String(entry).trim()).filter(Boolean);
      }
    } catch {
      // Fall through to the comma-separated form.
    }
  }
  return text
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function itemTypeOf(value: string): CollectionItem['itemType'] {
  const text = value.trim().toLowerCase();
  if (text === 'boardgame' || text === 'board game' || text === 'game') return 'boardgame';
  if (text === 'book') return 'book';
  return text ? 'other' : 'book';
}

function addedAtOf(value: string): number | undefined {
  const text = value.trim();
  if (!text) return undefined;
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/** Maps one row of Libib's export to the fields the shelves use. */
export function exportRecordToItem(record: ExportRecord): ExportedItem {
  return {
    exportId: record.id ?? '',
    title: record.title ?? '',
    creators: record.creators ?? '',
    publisher: record.publisher ?? '',
    language: '',
    year: yearOf(record.publish_date ?? ''),
    tags: tagsOf(record.tags ?? ''),
    group: record.group ?? '',
    coverUrl: undefined,
    itemType: itemTypeOf(record.item_type ?? ''),
    description: record.description ?? '',
    notes: record.notes ?? '',
    isbn13: record.ean_isbn13 ?? '',
    upc: record.upc_isbn10 ?? '',
    players: record.number_of_players ?? '',
    playTime: record.length ?? '',
    ageGroup: record.age_group ?? '',
    addedAt: addedAtOf(record.added ?? ''),
  };
}

export type ItemWithExport = CollectionItem & { exportId?: string };

/** Builds an export row from a cached item, for the offline CSV fallback. */
export function itemToExportRecord(item: ItemWithExport, collection: string): ExportRecord {
  const added = item.addedAt
    ? new Date(item.addedAt).toISOString().slice(0, 10)
    : '';

  return {
    id: item.exportId ?? item.id,
    item_type: item.itemType,
    title: item.title,
    creators: item.creators,
    first_name: '',
    last_name: '',
    collection,
    ean_isbn13: item.isbn13,
    upc_isbn10: item.upc,
    description: item.description,
    publisher: item.publisher,
    publish_date: item.year,
    group: item.group,
    tags: item.tags.join(', '),
    notes: item.notes,
    price: '',
    length: item.playTime,
    number_of_discs: '',
    number_of_players: item.players,
    age_group: item.ageGroup,
    ensemble: '',
    aspect_ratio: '',
    esrb: '',
    rating: '',
    review: '',
    review_date: '',
    status: '',
    began: '',
    completed: '',
    added,
    copies: '1',
  };
}

/** A complete CSV body for the cache fallback, with Libib's column order. */
export function cacheToCsv(items: readonly ItemWithExport[], collection: string): string {
  return toCsv([
    [...LIBIB_EXPORT_COLUMNS],
    ...items.map((item) =>
      LIBIB_EXPORT_COLUMNS.map((column) => itemToExportRecord(item, collection)[column]),
    ),
  ]);
}
