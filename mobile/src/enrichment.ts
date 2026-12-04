import { languageLabel } from './tags';

export interface EnrichedBook {
  title: string;
  creators: string;
  publisher: string;
  publishDate: string;
  description: string;
  price: string;
  coverUrl?: string;
  sourceUrl: string;
  sourceName: string;
  isbn13: string;
  isbn10?: string;
  language?: string;
}

interface SearchResult {
  url: string;
  title: string;
  snippet: string;
  host: string;
  score: number;
}

const RPG_SHOPS = [
  'todostuslibros.com',
  'grupoquorum.com',
  'vaporvell.cat',
  'libreriaproteo.com',
  'todocoleccion.net',
  'just4fun.ca',
  'cosmicgroup.eu',
  'kelz0r.dk',
  'efantasy.gr',
  'gocomix.it',
  'robotto.se',
  'nobleknight.com',
  'drivethrurpg.com',
  'rpggeek.com',
  'boardgamegeek.com',
  'miniaturemarket.com',
  'gamenerdz.com',
  'coolstuffinc.com',
  'meeplemart.com',
  '401games.ca',
  'frontlinehobbies.com.au',
];

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCodePoint(Number(num)))
    .replace(/&([a-z]+);/gi, (_, name: string) => ENTITIES[name.toLowerCase()] ?? `&${name};`);
}

function stripTags(value: string): string {
  return decodeEntities(value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
}

function meta(html: string, property: string): string | undefined {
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

function jsonLdItems(html: string): Record<string, unknown>[] {
  const items: Record<string, unknown>[] = [];
  const pattern = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    try {
      const parsed = JSON.parse(match[1].trim()) as unknown;
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const entry of list) {
        if (entry && typeof entry === 'object') {
          const record = entry as Record<string, unknown>;
          if (Array.isArray(record['@graph'])) {
            for (const graph of record['@graph']) {
              if (graph && typeof graph === 'object') items.push(graph as Record<string, unknown>);
            }
          } else {
            items.push(record);
          }
        }
      }
    } catch {
      // Ignore broken JSON-LD blocks.
    }
  }
  return items;
}

function pickProduct(items: Record<string, unknown>[]): Record<string, unknown> | undefined {
  for (const item of items) {
    const rawType = item['@type'];
    const type = (Array.isArray(rawType) ? rawType : [rawType]).join(' ').toLowerCase();
    if (type.includes('product') || type.includes('book')) return item;
  }
  return items[0];
}

async function fetchText(url: string, timeoutMs = 12000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url: string, timeoutMs = 9000): Promise<unknown | null> {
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

async function searchIsbn(isbn13: string): Promise<SearchResult[]> {
  const html = await fetchText(`https://html.duckduckgo.com/html/?q=%22${encodeURIComponent(isbn13)}%22`);
  if (!html) return [];

  const titles: string[] = [];
  const snippets: string[] = [];
  const links: string[] = [];

  const titlePattern = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = titlePattern.exec(html))) {
    links.push(decodeEntities(match[1]));
    titles.push(stripTags(match[2]));
  }

  const snippetPattern = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
  while ((match = snippetPattern.exec(html))) {
    snippets.push(stripTags(match[1]));
  }

  return links
    .map((href, index) => {
      let url = href;
      try {
        const parsed = new URL(href, 'https://duckduckgo.com');
        url = parsed.searchParams.get('uddg') ?? href;
      } catch {
        // Keep the original href.
      }
      if (!/^https?:/i.test(url)) return null;

      let host = '';
      try {
        host = new URL(url).hostname.replace(/^www\./, '');
      } catch {
        return null;
      }

      const shopIndex = RPG_SHOPS.findIndex((shop) => host.endsWith(shop));
      return {
        url,
        title: titles[index] ?? '',
        snippet: snippets[index] ?? '',
        host,
        score: shopIndex >= 0 ? 100 - shopIndex : 0,
      };
    })
    .filter((result): result is SearchResult => result !== null)
    .sort((a, b) => b.score - a.score);
}

interface ExtractedPage {
  title: string;
  description: string;
  image?: string;
  price: string;
  brand: string;
  publisher: string;
  published: string;
  language: string;
}

function extractPage(html: string, pageUrl: string, fallbackTitle: string, fallbackSnippet: string): ExtractedPage {
  const product = pickProduct(jsonLdItems(html)) ?? {};
  const rawOffers = product.offers;
  const offers = ((Array.isArray(rawOffers) ? rawOffers[0] : rawOffers) ?? {}) as Record<string, unknown>;
  const brand = (product.brand as Record<string, unknown> | undefined)?.name;
  const publisher = (product.publisher as Record<string, unknown> | undefined)?.name;
  const rawLanguage = product.inLanguage;
  const structuredLanguage =
    typeof rawLanguage === 'string'
      ? rawLanguage
      : Array.isArray(rawLanguage) && typeof rawLanguage[0] === 'string'
        ? rawLanguage[0]
        : '';
  const language = languageLabel(structuredLanguage);

  const title =
    meta(html, 'og:title') ??
    meta(html, 'twitter:title') ??
    stripTags(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '') ??
    fallbackTitle;

  const description =
    meta(html, 'og:description') ??
    meta(html, 'description') ??
    meta(html, 'twitter:description') ??
    (typeof product.description === 'string' ? product.description : '') ??
    fallbackSnippet;

  const imageCandidates: string[] = [];
  const ogImage = meta(html, 'og:image');
  if (ogImage) imageCandidates.push(ogImage);

  const ldImage = product.image;
  if (typeof ldImage === 'string') imageCandidates.push(ldImage);
  if (Array.isArray(ldImage)) {
    for (const entry of ldImage) {
      if (typeof entry === 'string') imageCandidates.push(entry);
      else if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).url === 'string') {
        imageCandidates.push((entry as Record<string, unknown>).url as string);
      }
    }
  }

  const imgPattern = /<img[^>]+(?:src|data-src|data-image)=["']([^"']+)["']/gi;
  let imgMatch: RegExpExecArray | null;
  while ((imgMatch = imgPattern.exec(html))) imageCandidates.push(decodeEntities(imgMatch[1]));

  const images = imageCandidates
    .map((src) => {
      try {
        return new URL(src, pageUrl).toString();
      } catch {
        return null;
      }
    })
    .filter((src): src is string => Boolean(src))
    .filter((src) => !/(fachada|logo|banner|sprite|icon|placeholder|pixel_gris)/i.test(src))
    .filter((src) => /\.(jpe?g|jfif|png|webp|gif)(\?|$)/i.test(src));

  const image =
    images.find((src) => /rainpos|product|cover|item|large|full/i.test(src)) ?? images[0];

  const price =
    (typeof offers.price === 'number' || typeof offers.price === 'string'
      ? String(offers.price)
      : '') ||
    meta(html, 'product:price:amount') ||
    meta(html, 'og:price:amount') ||
    '';

  const published =
    (typeof product.datePublished === 'string' ? product.datePublished : '') ||
    meta(html, 'article:published_time') ||
    '';

  return {
    title: decodeEntities(title),
    description: stripTags(description),
    image,
    price,
    brand: typeof brand === 'string' ? brand : '',
    publisher: typeof publisher === 'string' ? publisher : '',
    published,
    language,
  };
}

function publisherFromIsbn(isbn13: string): string {
  const map: Record<string, string> = {
    '0-7869': 'Wizards of the Coast',
    '0-88038': 'TSR',
    '1-55634': 'Steve Jackson Games',
    '0-933084': 'Chaosium',
    '1-56504': 'White Wolf',
    '1-55560': 'FASA',
    '0-937279': 'R. Talsorian Games',
    '1-58994': 'Goodman Games',
    '84-88966': 'La Factoría de Ideas',
  };
  const isbn10 = isbn13.startsWith('978') ? isbn13.slice(3) : isbn13;

  for (const [prefix, publisher] of Object.entries(map)) {
    if (isbn10.startsWith(prefix.replace(/-/g, ''))) return publisher;
  }
  return '';
}

function isbn10From13(isbn13: string): string | undefined {
  if (!isbn13.startsWith('978')) return undefined;
  const core = isbn13.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i += 1) sum += Number(core[i]) * (10 - i);
  const check = (11 - (sum % 11)) % 11;
  return `${core}${check === 10 ? 'X' : check}`;
}

async function enrichFromOpenLibrary(book: EnrichedBook): Promise<EnrichedBook> {
  if (book.creators && book.publishDate) return book;

  const query = book.title
    .replace(/\(.*?\)/g, ' ')
    .replace(/\b(alternate|alt|limited|cover|hc|hardcover|edition)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const payload = asRecord(
    await fetchJson(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=3&fields=title,author_name,first_publish_year,publisher`,
    ),
  );
  if (!payload) return book;

  const docs = Array.isArray(payload.docs) ? payload.docs : [];
  const doc = docs
    .map((entry) => asRecord(entry))
    .find((entry): entry is Record<string, unknown> => {
      if (!entry) return false;
      return typeof entry.title === 'string';
    });

  if (!doc) return book;

  const authors = Array.isArray(doc.author_name)
    ? doc.author_name.filter((author): author is string => typeof author === 'string')
    : [];
  const publishers = Array.isArray(doc.publisher)
    ? doc.publisher.filter((publisher): publisher is string => typeof publisher === 'string')
    : [];

  return {
    ...book,
    creators: book.creators || authors.join(', '),
    publisher: book.publisher || publishers[0] || publisherFromIsbn(book.isbn13),
    publishDate:
      book.publishDate ||
      (typeof doc.first_publish_year === 'number' ? `${doc.first_publish_year}-01-01` : ''),
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

async function lookupSpanishIsbn(isbn13: string): Promise<EnrichedBook | null> {
  if (!isbn13.startsWith('97884')) return null;

  const searchHtml = await fetchText(
    `https://www.todostuslibros.com/busquedas?keyword=${encodeURIComponent(isbn13)}`,
  );
  if (!searchHtml) return null;

  const links = Array.from(
    searchHtml.matchAll(/href="(https:\/\/www\.todostuslibros\.com\/libros\/[^"]+)"/g),
    (match) => decodeEntities(match[1]),
  );

  const compact = isbn13.replace(/\D/g, '');
  const url = links.find((link) => link.replace(/\D/g, '').includes(compact)) ?? links[0];
  if (!url) return null;

  const html = await fetchText(url);
  if (!html) return null;

  const page = extractPage(html, url, '', '');
  if (!page.title || !page.image) return null;

  return {
    title: page.title,
    creators: '',
    publisher: page.publisher || page.brand || publisherFromIsbn(isbn13),
    publishDate: page.published ? page.published.slice(0, 10) : '',
    description: page.description,
    price: page.price,
    coverUrl: page.image,
    sourceUrl: url,
    sourceName: 'todostuslibros.com',
    isbn13,
    isbn10: isbn10From13(isbn13),
    language: page.language,
  };
}

export async function resolveExternalBook(isbn13: string): Promise<EnrichedBook | null> {
  const direct = await lookupSpanishIsbn(isbn13);
  if (direct) return enrichFromOpenLibrary(direct);

  const results = await searchIsbn(isbn13);
  if (results.length === 0) return null;

  let best: EnrichedBook | null = null;

  for (const result of results.slice(0, 6)) {
    const html = await fetchText(result.url);
    if (!html) continue;

    const page = extractPage(html, result.url, result.title, result.snippet);
    if (!page.title && !page.image) continue;

    const candidate: EnrichedBook = {
      title: page.title || result.title,
      creators: '',
      publisher: page.publisher || page.brand || publisherFromIsbn(isbn13),
      publishDate: page.published ? page.published.slice(0, 10) : '',
      description: page.description || result.snippet,
      price: page.price,
      coverUrl: page.image,
      sourceUrl: result.url,
      sourceName: result.host,
      isbn13,
      isbn10: isbn10From13(isbn13),
      language: page.language,
    };

    if (!best || (!best.coverUrl && candidate.coverUrl)) best = candidate;
    if (candidate.coverUrl && candidate.title) break;
  }

  return best ? enrichFromOpenLibrary(best) : null;
}
