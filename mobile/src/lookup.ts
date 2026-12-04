export interface BookLookup {
  title: string;
  subtitle?: string;
  authors: string[];
  publisher?: string;
  publishDate?: string;
  coverUrl?: string;
  description?: string;
  source: 'openlibrary' | 'google';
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

export async function lookupByIsbn(isbn13: string | undefined): Promise<BookLookup | null> {
  if (!isbn13) return null;

  const fromOpenLibrary = await lookupOpenLibrary(isbn13);
  if (fromOpenLibrary) return fromOpenLibrary;

  return lookupGoogleBooks(isbn13);
}
