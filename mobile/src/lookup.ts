import { decodeEntities, stripTags } from './adapters/web';

export interface BookLookup {
  title: string;
  subtitle?: string;
  authors: string[];
  publisher?: string;
  publishDate?: string;
  coverUrl?: string;
  description?: string;
  source: 'openlibrary' | 'google' | 'goodreads';
  sourceUrl?: string;
}

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
};

/**
 * Goodreads answers a missing cover with a generic social image or a
 * "no photo" asset. Neither is a book cover.
 */
const GOODREADS_PLACEHOLDER_IMAGE =
  /(?:gr-assets\.com\/assets\/(?:facebook|nophoto)\/|goodreads_wide)/i;

const GOODREADS_BAD_TITLE =
  /(?:robot check|captcha|page not found|not a robot|access denied)/i;

async function fetchPage(
  url: string,
  timeoutMs = 8000,
): Promise<{ text: string; url: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: BROWSER_HEADERS,
    });
    if (!response.ok) return null;
    return { text: await response.text(), url: response.url || url };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function metaContent(html: string, property: string): string | undefined {
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']*)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${property}["']`, 'i'),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return decodeEntities(match[1]);
  }
  return undefined;
}

function jsonLdBook(html: string): Record<string, unknown> | undefined {
  const pattern = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    try {
      const parsed = JSON.parse(match[1].trim()) as unknown;
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue;
        const record = entry as Record<string, unknown>;
        const graph = Array.isArray(record['@graph']) ? record['@graph'] : [record];
        for (const item of graph) {
          if (!item || typeof item !== 'object') continue;
          const rawType = (item as Record<string, unknown>)['@type'];
          const type = (Array.isArray(rawType) ? rawType : [rawType]).join(' ').toLowerCase();
          if (type.includes('book')) return item as Record<string, unknown>;
        }
      }
    } catch {
      // Ignore broken JSON-LD blocks.
    }
  }
  return undefined;
}

function collectNames(value: unknown): string[] {
  const names: string[] = [];
  const collect = (entry: unknown) => {
    if (typeof entry === 'string') {
      const name = entry.trim();
      if (name) names.push(name);
    } else if (Array.isArray(entry)) {
      entry.forEach(collect);
    } else if (entry && typeof entry === 'object') {
      const name = (entry as Record<string, unknown>).name;
      if (typeof name === 'string' && name.trim()) names.push(name.trim());
    }
  };
  collect(value);
  return Array.from(new Set(names));
}

function recordName(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const name = (value as Record<string, unknown>).name;
    if (typeof name === 'string') return name;
  }
  return undefined;
}

async function fetchJson(url: string, timeoutMs = 6500): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    return (await response.json()) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

async function lookupOpenLibrary(isbn13: string): Promise<BookLookup | null> {
  const url = `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(
    isbn13,
  )}&format=json&jscmd=data`;
  const payload = asRecord(await fetchJson(url));
  if (!payload) return null;

  const book = asRecord(payload[`ISBN:${isbn13}`]);
  if (!book) return null;

  const authors = asArray(book.authors)
    .map((author) => asString(asRecord(author)?.name))
    .filter((name): name is string => Boolean(name));

  const publishers = asArray(book.publishers)
    .map((publisher) => asString(asRecord(publisher)?.name))
    .filter((name): name is string => Boolean(name));

  const cover = asRecord(book.cover);

  return {
    title: asString(book.title) ?? 'Untitled',
    subtitle: asString(book.subtitle),
    authors,
    publisher: publishers[0],
    publishDate: asString(book.publish_date),
    coverUrl: asString(cover?.medium) ?? asString(cover?.small) ?? asString(cover?.large),
    description: asString(book.notes),
    source: 'openlibrary',
  };
}

/**
 * Goodreads has a stable ISBN route: /book/isbn/<isbn> redirects to the book
 * page. It often has a cover for old RPG books that Open Library and the
 * ISBN agencies only know as a title. The page's JSON-LD is the most reliable
 * source for title and authors; og:image supplies the cover.
 */
async function lookupGoodreads(isbn13: string): Promise<BookLookup | null> {
  const page = await fetchPage(
    `https://www.goodreads.com/book/isbn/${encodeURIComponent(isbn13)}`,
    6000,
  );
  if (!page) return null;

  const book = jsonLdBook(page.text);
  // Do not fall back to the document <title>: a challenge or error page's
  // title ("Goodreads", "Robot Check") is not a book title.
  const title =
    (typeof book?.name === 'string' ? book.name : undefined) ??
    metaContent(page.text, 'og:title');
  if (!title || GOODREADS_BAD_TITLE.test(title)) return null;

  const rawCover =
    metaContent(page.text, 'og:image') ??
    (typeof book?.image === 'string' ? book.image : undefined);
  const coverUrl =
    rawCover && !GOODREADS_PLACEHOLDER_IMAGE.test(rawCover) ? rawCover : undefined;

  const description =
    metaContent(page.text, 'og:description') ??
    (typeof book?.description === 'string' ? stripTags(book.description) : undefined);

  return {
    title,
    authors: collectNames(book?.author),
    publisher: recordName(book?.publisher),
    publishDate:
      typeof book?.datePublished === 'string' ? book.datePublished : undefined,
    coverUrl,
    description,
    source: 'goodreads',
    sourceUrl: page.url,
  };
}

async function lookupGoogleBooks(isbn13: string): Promise<BookLookup | null> {
  const url = `https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(isbn13)}`;
  const payload = asRecord(await fetchJson(url));
  if (!payload) return null;

  const items = asArray(payload.items);
  const info = asRecord(asRecord(items[0])?.volumeInfo);
  if (!info) return null;

  const authors = asArray(info.authors).filter(
    (author): author is string => typeof author === 'string',
  );
  const imageLinks = asRecord(info.imageLinks);

  return {
    title: asString(info.title) ?? 'Untitled',
    subtitle: asString(info.subtitle),
    authors,
    publisher: asString(info.publisher),
    publishDate: asString(info.publishedDate),
    coverUrl: asString(imageLinks?.thumbnail)?.replace(/^http:/, 'https:'),
    description: asString(info.description),
    source: 'google',
  };
}

export async function lookupOpenLibraryByIsbn(isbn13: string): Promise<BookLookup | null> {
  return lookupOpenLibrary(isbn13);
}

export async function lookupGoodreadsByIsbn(isbn13: string): Promise<BookLookup | null> {
  return lookupGoodreads(isbn13);
}

export async function lookupByIsbn(isbn13: string | undefined): Promise<BookLookup | null> {
  if (!isbn13) return null;

  const fromOpenLibrary = await lookupOpenLibrary(isbn13);
  if (fromOpenLibrary) return fromOpenLibrary;

  return lookupGoogleBooks(isbn13);
}
