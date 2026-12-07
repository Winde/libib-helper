import { isbn10To13, type NormalizedBarcode } from '../isbn';
import { resolveExternalBook, type EnrichedBook } from '../enrichment';
import type { AdapterItem, LookupAdapter, LookupOptions } from './types';

function itemFromEnrichedBook(book: EnrichedBook): AdapterItem {
  return {
    barcode: book.isbn13,
    isbn13: book.isbn13,
    isbn10: book.isbn10,
    title: book.title,
    creators: book.creators,
    publisher: book.publisher,
    publishDate: book.publishDate,
    description: book.description,
    price: book.price,
    coverUrl: book.coverUrl,
    coverCandidates: book.coverCandidates,
    sourceUrl: book.sourceUrl,
    sourceName: book.sourceName,
    language: book.language,
  };
}

async function resolveBook(
  code: NormalizedBarcode,
  options: LookupOptions = {},
): Promise<AdapterItem | null> {
  const isbn13 = code.isbn13 ?? (code.isbn10 ? isbn10To13(code.isbn10) : undefined);
  if (!isbn13) return null;

  // Enrichment owns the RPG source list, the Spanish ISBN shortcut, the
  // retailer/Open Library quality merge and the cache. The adapter only
  // translates its result into the collection-neutral shape.
  const book = await resolveExternalBook(isbn13, { title: options.title });
  return book ? itemFromEnrichedBook(book) : null;
}

function defaults(item: AdapterItem): { tags: string[]; group?: string; notes?: string } {
  const tags = new Set<string>(['rpg']);
  const isDnd = /dungeons?\s*&\s*dragons|\bd&d\b/i.test(item.title);

  if (isDnd) tags.add('dungeons & dragons');
  if (/world of warcraft/i.test(item.title)) tags.add('world of warcraft');
  if (/alternate|alt cover/i.test(item.title)) tags.add('alternate cover');

  return {
    tags: Array.from(tags),
    group: isDnd ? 'Dungeons & Dragons' : undefined,
    notes: item.sourceName ? `Source: ${item.sourceName}` : undefined,
  };
}

export const rpgAdapter: LookupAdapter = {
  id: 'rpg',
  label: 'RPG books',
  shortLabel: 'RPG',
  description:
    'Uses the RPG enrichment pipeline: Spanish ISBN lookup, Open Library / Google Books and RPG retailers, merged by source quality.',
  itemType: 'book',
  accepts: (code) => Boolean(code.isbn13 || code.isbn10),
  resolve: (code) => resolveBook(code),
  defaults,
};
