import { LANGUAGES, languageLabel, normalizeTags } from './tags';
import type { BoxSize } from './boxSizes';
import type { LibibItemSort } from './libib';

/** A Libib item reduced to the fields the collection views can sort and group by. */
export interface CollectionItem {
  id: string;
  /** Libib's per-account item id, used when uploading a replacement cover. */
  joinId?: string;
  title: string;
  creators: string;
  publisher: string;
  language: string;
  year: string;
  tags: string[];
  group: string;
  coverUrl?: string;
  itemType: 'book' | 'boardgame' | 'other';
  description: string;
  notes: string;
  isbn13: string;
  upc: string;
  players: string;
  playTime: string;
  ageGroup: string;
  /** Local, edition-aware box profile attached by CollectionScreen. */
  box?: BoxSize;
  addedAt?: number;
}

export interface CollectionStats {
  items: number;
  creators: number;
  publishers: number;
  languages: number;
  tags: number;
}

export interface ShelfGroup {
  key: string;
  title: string;
  items: CollectionItem[];
}

/**
 * Sorting is delegated to Libib so the shelf can page in order. Only these
 * keys are supported by the item endpoint; local-only dimensions (publisher,
 * language, type, tag) cannot be paged coherently and are deliberately absent.
 */
export const SORT_OPTIONS = [
  { key: 'title', label: 'Title', hint: 'A–Z', serverKey: 'title_sort_key' },
  {
    key: 'creator',
    label: 'Creator',
    hint: 'Author / designer',
    serverKey: 'creators_sort_key',
  },
  { key: 'recent', label: 'Recent', hint: 'Latest first', serverKey: 'added' },
  { key: 'year', label: 'Published', hint: 'Oldest first', serverKey: 'publish_date' },
] as const;

export type SortKey = (typeof SORT_OPTIONS)[number]['key'];

export function serverSortKey(sort: SortKey): LibibItemSort {
  return SORT_OPTIONS.find((option) => option.key === sort)?.serverKey ?? 'title_sort_key';
}

type UnknownRecord = Record<string, unknown>;

const IGNORED_TITLE_PREFIX = /^(?:the|a|an|el|la|los|las|un|una|le|les|der|die|das)\s+/i;

const TITLE_BUCKETS: { label: string; test: (letter: string) => boolean }[] = [
  { label: '#', test: (letter) => !/[a-z]/.test(letter) },
  { label: 'A–C', test: (letter) => letter >= 'a' && letter <= 'c' },
  { label: 'D–F', test: (letter) => letter >= 'd' && letter <= 'f' },
  { label: 'G–I', test: (letter) => letter >= 'g' && letter <= 'i' },
  { label: 'J–L', test: (letter) => letter >= 'j' && letter <= 'l' },
  { label: 'M–O', test: (letter) => letter >= 'm' && letter <= 'o' },
  { label: 'P–R', test: (letter) => letter >= 'p' && letter <= 'r' },
  { label: 'S–U', test: (letter) => letter >= 's' && letter <= 'u' },
  { label: 'V–X', test: (letter) => letter >= 'v' && letter <= 'x' },
  { label: 'Y–Z', test: (letter) => letter >= 'y' && letter <= 'z' },
];

const LANGUAGE_BY_CODE = new Map(LANGUAGES.map((language) => [language.code, language.label]));
const LANGUAGE_LABELS = new Set(LANGUAGES.map((language) => language.label));
const LANGUAGE_CODES = new Set(LANGUAGES.map((language) => language.code));

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pick(source: UnknownRecord, keys: string[]): unknown {
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function cleanText(value: string): string {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Libib sometimes returns list fields (creators, publisher, tags) as a JSON
 * string such as `["Deidre Brooks", "Ian Lemke"]`. Decode those so they read
 * as plain text instead of leaking the brackets and quotes into the UI.
 */
function parseJsonText(value: string): unknown {
  const text = value.trim();
  const wrapped =
    (text.startsWith('[') && text.endsWith(']')) || (text.startsWith('{') && text.endsWith('}'));
  if (!wrapped) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function textOf(value: unknown): string {
  if (typeof value === 'string') {
    const decoded = parseJsonText(value);
    return decoded === undefined ? cleanText(value) : textOf(decoded);
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) {
    return value
      .map(textOf)
      .filter(Boolean)
      .join(', ');
  }
  if (isRecord(value)) {
    return textOf(pick(value, ['name', 'title', 'label', 'value', 'text']));
  }
  return '';
}

function textField(source: UnknownRecord, keys: string[]): string {
  return textOf(pick(source, keys));
}

function listOf(value: unknown, splitOnCommas = false): string[] {
  const decoded = typeof value === 'string' ? parseJsonText(value) : undefined;
  const list = decoded ?? value;
  if (Array.isArray(list)) {
    return list.map(textOf).filter(Boolean);
  }
  const text = textOf(value);
  if (!text) return [];
  return splitOnCommas ? text.split(',') : [text];
}

const COVER_KEYS = [
  'image',
  'cover',
  'cover_url',
  'coverUrl',
  'image_url',
  'imageUrl',
  'cover_image',
  'coverImage',
  'image_large',
  'imageLarge',
  'image_small',
  'imageSmall',
  'thumbnail',
  'thumb',
  'photo',
  'picture',
  'img',
  'artwork',
  'book_image',
  'bookImage',
  'media_image',
  'mediaImage',
];

const COVER_OBJECT_KEYS = [
  'url',
  'src',
  'image',
  'image_url',
  'imageUrl',
  'path',
  'large',
  'medium',
  'small',
  'full',
  'thumb',
  'thumbnail',
  'file',
  'filename',
  'name',
];

function imageUrlFromText(value: string): string | undefined {
  let text = value.trim();
  if (!text) return undefined;

  if (text.startsWith('<')) {
    const match = text.match(/(?:src|href)=["']([^"']+)["']/i);
    if (!match) return undefined;
    text = match[1].trim();
  }

  if (text === 'null' || text === 'false') return undefined;
  if (text.startsWith('data:image/')) return text;
  if (text.startsWith('//')) return `https:${text}`;
  if (/^https?:\/\//i.test(text)) return text.replace(/^http:/i, 'https:');
  if (text.startsWith('/')) {
    const path = text.replace(/^\/+/, '');
    if (/^[a-z0-9._-]+\.(?:jpe?g|png|webp|gif|avif)(?:\?.*)?$/i.test(path)) {
      return `https://d23tvywehq0xq.cloudfront.net/${path}`;
    }
    return `https://www.libib.com${text}`;
  }

  if (/^[a-z0-9._-]+\.(?:jpe?g|png|webp|gif|avif)(?:\?.*)?$/i.test(text)) {
    // Libib's covers live on a public CloudFront bucket. Older mobile payloads
    // have returned only the file name rather than the full URL.
    return `https://d23tvywehq0xq.cloudfront.net/${text}`;
  }

  if (text.includes('/')) {
    return `https://www.libib.com/${text.replace(/^\.?\//, '')}`;
  }

  return undefined;
}

function coverUrlOf(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const url = coverUrlOf(entry);
      if (url) return url;
    }
    return undefined;
  }

  if (isRecord(value)) {
    for (const key of COVER_OBJECT_KEYS) {
      const url = coverUrlOf(value[key]);
      if (url) return url;
    }
    for (const entry of Object.values(value)) {
      const url = coverUrlOf(entry);
      if (url) return url;
    }
    return undefined;
  }

  return imageUrlFromText(textOf(value));
}

function coverUrlFrom(source: UnknownRecord): string | undefined {
  for (const key of COVER_KEYS) {
    const url = coverUrlOf(source[key]);
    if (url) return url;
  }
  return undefined;
}

const COVER_VERSION_PARAM = 'libibv';

/**
 * Strip the version query parameter this app adds when it needs to bypass the
 * platform image cache. Two cover URLs that differ only by that parameter point
 * at the same Libib artwork.
 */
export function coverUrlWithoutVersion(url: string): string {
  const queryStart = url.indexOf('?');
  if (queryStart < 0) return url;
  const base = url.slice(0, queryStart);
  const params = url
    .slice(queryStart + 1)
    .split('&')
    .filter((param) => !param.startsWith(`${COVER_VERSION_PARAM}=`));
  return params.length ? `${base}?${params.join('&')}` : base;
}

export function sameCoverUrl(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  return coverUrlWithoutVersion(a) === coverUrlWithoutVersion(b);
}

/**
 * Point a cover URL at the current cache generation. Only remote URLs get the
 * parameter; local cached files and data URIs are left untouched.
 */
export function coverUrlWithVersion(
  url: string | undefined,
  version: number | string,
): string | undefined {
  if (!url || !/^https?:\/\//i.test(url)) return url;
  const clean = coverUrlWithoutVersion(url);
  const separator = clean.includes('?') ? '&' : '?';
  return `${clean}${separator}${COVER_VERSION_PARAM}=${version}`;
}

function knownLanguage(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return '';
  if (LANGUAGE_LABELS.has(trimmed)) return trimmed;
  if (LANGUAGE_CODES.has(trimmed)) return LANGUAGE_BY_CODE.get(trimmed) ?? '';
  const resolved = languageLabel(trimmed);
  if (LANGUAGE_LABELS.has(resolved)) return resolved;
  return LANGUAGE_BY_CODE.get(resolved) ?? '';
}

function languageFromTags(tags: string[]): string {
  for (const tag of tags) {
    const language = knownLanguage(tag);
    if (language) return language;
  }
  return '';
}

function itemTypeOf(value: unknown): CollectionItem['itemType'] | undefined {
  const text = textOf(value).toLowerCase();
  if (!text) return undefined;
  if (/board|game|toy|puzzle/.test(text)) return 'boardgame';
  if (/book|comic|manga|magazine|novel/.test(text)) return 'book';
  return 'other';
}

function itemTypeFrom(source: UnknownRecord): CollectionItem['itemType'] {
  const explicit = itemTypeOf(
    pick(source, ['item_type', 'itemType', 'type', 'media_type', 'mediaType']),
  );
  if (explicit) return explicit;
  if (pick(source, ['number_of_players', 'players', 'play_time', 'playTime', 'age_group'])) {
    return 'boardgame';
  }
  // Libib is primarily a book catalog and its mobile list omits the type for
  // some older records; books are the safer default.
  return 'book';
}

function yearOf(source: UnknownRecord): string {
  const raw = pick(source, [
    'publish_year',
    'publishYear',
    'year',
    'publish_date',
    'publishDate',
    'published',
    'date',
    'release_date',
  ]);
  const text = textOf(raw);
  const match = text.match(/(1[5-9]\d{2}|20\d{2})/);
  return match?.[1] ?? '';
}

function addedAtOf(source: UnknownRecord): number | undefined {
  const raw = pick(source, [
    'created',
    'created_at',
    'createdAt',
    'date_added',
    'dateAdded',
    'added',
    'added_at',
    'addedAt',
    'timestamp',
  ]);
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1_000_000_000_000 ? raw : raw > 1_000_000_000 ? raw * 1000 : undefined;
  }
  const text = textOf(raw);
  if (!text) return undefined;
  if (/^\d+$/.test(text)) return addedAtOf({ timestamp: Number(text) });
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/**
 * The mobile endpoint is undocumented, so item fields are read through a list
 * of known spellings and tolerate arrays/objects. Unknown items are skipped
 * rather than crashing the whole shelf.
 */
export function normalizeCollectionItems(raw: unknown[]): CollectionItem[] {
  const items: CollectionItem[] = [];
  const seen = new Set<string>();

  raw.forEach((entry, index) => {
    if (!isRecord(entry)) return;

    const nested = pick(entry, ['item', 'info', 'data']);
    const source =
      !textField(entry, ['title', 'name', 'item_title']) && isRecord(nested) ? nested : entry;

    const title = textField(source, ['title', 'name', 'item_title']);
    if (!title) return;

    const tags = normalizeTags(
      listOf(pick(source, ['tags', 'tag', 'tag_names', 'tagNames']), true),
    );
    const statedLanguage = textField(source, [
      'language',
      'lang',
      'item_language',
      'itemLanguage',
    ]);
    const language = knownLanguage(statedLanguage) || languageFromTags(tags);

    const rawId = pick(source, ['id', 'item_id', 'itemId', 'join_id', 'joinId', 'uid']);
    const id = textOf(rawId) || `item-${index}-${title.toLowerCase().replace(/\W+/g, '-')}`;
    if (seen.has(id)) return;
    seen.add(id);

    const joinId = textOf(pick(source, ['join_id', 'joinId']));

    const item: CollectionItem = {
      id,
      joinId: joinId || undefined,
      title,
      creators: textField(source, [
        'creators',
        'creator',
        'authors',
        'author',
        'designers',
        'designer',
      ]),
      publisher: textField(source, [
        'publisher',
        'publishers',
        'publish_house',
        'publisher_name',
        'publisherName',
      ]),
      language,
      year: yearOf(source),
      tags,
      group: textField(source, ['group', 'series', 'collection', 'group_name', 'groupName']),
      coverUrl: coverUrlFrom(source),
      itemType: itemTypeFrom(source),
      description: textField(source, ['description', 'summary', 'synopsis']),
      notes: textField(source, ['notes', 'note', 'private_notes', 'privateNotes']),
      isbn13: textField(source, ['ean_isbn13', 'isbn13', 'isbn_13', 'ean']),
      upc: textField(source, ['upc_isbn10', 'upc', 'upc_a', 'isbn10', 'isbn_10']),
      players: textField(source, [
        'number_of_players',
        'players',
        'player_count',
        'playerCount',
      ]),
      playTime: textField(source, [
        'play_time',
        'playTime',
        'playing_time',
        'playingTime',
        'length_of',
        'lengthOf',
      ]),
      ageGroup: textField(source, ['age_group', 'ageGroup', 'min_age', 'minAge']),
      addedAt: addedAtOf(source),
    };

    items.push(item);
  });

  return items;
}

export function titleSortKey(title: string): string {
  return title.replace(IGNORED_TITLE_PREFIX, '') || title;
}

export function primaryCreator(creators: string): string {
  return creators.split(',')[0]?.trim() ?? '';
}

export function typeLabel(itemType: CollectionItem['itemType']): string {
  if (itemType === 'book') return 'Books';
  if (itemType === 'boardgame') return 'Games';
  return 'Other';
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
}

function byTitle(a: CollectionItem, b: CollectionItem): number {
  return compareText(titleSortKey(a.title), titleSortKey(b.title)) || compareText(a.title, b.title);
}

function titleBucket(title: string): string {
  const first = titleSortKey(title).charAt(0).toLowerCase();
  let letter = first;
  try {
    letter = first.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  } catch {
    // Older JS engines without Unicode normalization keep the original letter.
  }
  return TITLE_BUCKETS.find((bucket) => bucket.test(letter))?.label ?? '#';
}

function groupedBy(
  items: CollectionItem[],
  valueOf: (item: CollectionItem) => string[],
  unknownLabel: string,
): ShelfGroup[] {
  const groups = new Map<string, { title: string; items: CollectionItem[] }>();

  for (const item of items) {
    const values = valueOf(item).map((value) => value.trim()).filter(Boolean);
    const labels = values.length ? Array.from(new Set(values)) : [unknownLabel];
    for (const label of labels) {
      const key = label.toLowerCase();
      const group = groups.get(key);
      if (group) group.items.push(item);
      else groups.set(key, { title: label, items: [item] });
    }
  }

  return Array.from(groups, ([key, group]) => ({
    key,
    title: group.title,
    items: group.items.sort(byTitle),
  })).sort((a, b) => {
    if (a.title === unknownLabel) return 1;
    if (b.title === unknownLabel) return -1;
    return compareText(a.title, b.title);
  });
}

/**
 * Groups items as they arrive without reordering them or their shelves.
 *
 * A label that reappears after another label starts a new shelf run instead of
 * growing the earlier shelf. That keeps paging append-only: later pages can
 * only extend the last run or add runs at the end, never insert a shelf above
 * the reader.
 */
function groupedInOrder(
  items: CollectionItem[],
  valueOf: (item: CollectionItem) => string[],
  unknownLabel: string,
): ShelfGroup[] {
  const groups: ShelfGroup[] = [];
  let run = 0;

  for (const item of items) {
    const values = valueOf(item)
      .map((value) => value.trim())
      .filter(Boolean);
    const label = values[0] ?? unknownLabel;
    const current = groups[groups.length - 1];

    if (!current || current.title !== label) {
      groups.push({
        key: `${label.toLowerCase()}#${run}`,
        title: label,
        items: [item],
      });
      run += 1;
    } else {
      current.items.push(item);
    }
  }

  return groups;
}

export interface BuildShelvesOptions {
  /** Libib already returned the items in this order; do not re-sort them. */
  preserveOrder?: boolean;
}

/**
 * Split a group into shelf rows without reflowing rows already on screen.
 * An item listed in `pageBreaks` always starts a new row, so a partially filled
 * row from an earlier page is never backfilled when the next page arrives.
 */
export function chunkShelfItems(
  items: CollectionItem[],
  columns: number,
  pageBreaks?: ReadonlySet<string>,
): CollectionItem[][] {
  const rows: CollectionItem[][] = [];
  let current: CollectionItem[] = [];
  for (const item of items) {
    if (current.length && pageBreaks?.has(item.id)) {
      rows.push(current);
      current = [];
    }
    current.push(item);
    if (current.length >= columns) {
      rows.push(current);
      current = [];
    }
  }
  if (current.length) rows.push(current);
  return rows;
}

export function buildShelves(
  items: CollectionItem[],
  sort: SortKey,
  options: BuildShelvesOptions = {},
): ShelfGroup[] {
  if (!items.length) return [];
  const preserveOrder = options.preserveOrder === true;

  switch (sort) {
    case 'title': {
      if (preserveOrder) {
        return groupedInOrder(items, (item) => [titleBucket(item.title)], '#');
      }
      const groups = new Map<string, CollectionItem[]>();
      for (const item of items) {
        const bucket = titleBucket(item.title);
        const group = groups.get(bucket);
        if (group) group.push(item);
        else groups.set(bucket, [item]);
      }
      return TITLE_BUCKETS.filter((bucket) => groups.has(bucket.label)).map((bucket) => ({
        key: bucket.label,
        title: bucket.label,
        items: (groups.get(bucket.label) ?? []).sort(byTitle),
      }));
    }
    case 'creator':
      return preserveOrder
        ? groupedInOrder(items, (item) => [primaryCreator(item.creators)], 'Unknown creator')
        : groupedBy(items, (item) => [primaryCreator(item.creators)], 'Unknown creator');
    case 'year': {
      if (preserveOrder) {
        return groupedInOrder(items, (item) => [item.year], 'Unknown year');
      }
      const groups = new Map<string, CollectionItem[]>();
      for (const item of items) {
        const key = item.year || 'Unknown year';
        const group = groups.get(key);
        if (group) group.push(item);
        else groups.set(key, [item]);
      }
      return Array.from(groups, ([title, groupItems]) => ({
        key: title,
        title,
        items: groupItems.sort(byTitle),
      })).sort((a, b) => {
        if (a.title === 'Unknown year') return 1;
        if (b.title === 'Unknown year') return -1;
        return Number(b.title) - Number(a.title);
      });
    }
    case 'recent': {
      const dated = items.some((item) => item.addedAt !== undefined);
      if (preserveOrder) {
        return [
          {
            key: 'recent',
            title: dated ? 'Recently added' : 'All items',
            items,
          },
        ];
      }
      const numericId = (item: CollectionItem) => {
        const id = Number(item.id);
        return Number.isFinite(id) ? id : 0;
      };
      const sorted = [...items].sort(
        (a, b) => (b.addedAt ?? numericId(b)) - (a.addedAt ?? numericId(a)) || byTitle(a, b),
      );
      return [
        {
          key: 'recent',
          title: dated ? 'Recently added' : 'All items',
          items: sorted,
        },
      ];
    }
    default:
      return [
        {
          key: 'all',
          title: 'All items',
          items: preserveOrder ? items : [...items].sort(byTitle),
        },
      ];
  }
}

export function collectionStats(items: CollectionItem[]): CollectionStats {
  const creators = new Set<string>();
  const publishers = new Set<string>();
  const languages = new Set<string>();
  const tags = new Set<string>();

  for (const item of items) {
    const creator = primaryCreator(item.creators).toLowerCase();
    if (creator) creators.add(creator);
    if (item.publisher) publishers.add(item.publisher.toLowerCase());
    if (item.language) languages.add(item.language);
    for (const tag of item.tags) tags.add(tag);
  }

  return {
    items: items.length,
    creators: creators.size,
    publishers: publishers.size,
    languages: languages.size,
    tags: tags.size,
  };
}
