import AsyncStorage from '@react-native-async-storage/async-storage';
import { candidatesFromUrls, mergeCoverCandidates } from './adapters/covers';
import type { CoverCandidate } from './adapters/types';
import { lookupOpenLibraryByIsbn, type BookLookup } from './lookup';
import { languageLabel } from './tags';

export interface EnrichedBook {
  title: string;
  creators: string;
  publisher: string;
  publishDate: string;
  description: string;
  price: string;
  coverUrl?: string;
  coverCandidates?: CoverCandidate[];
  sourceUrl: string;
  sourceName: string;
  isbn13: string;
  isbn10?: string;
  language?: string;
  sources?: { name: string; url: string }[];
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
  // Spanish RPG publishers/shops: they usually publish an unwatermarked
  // front cover even when the ISBN databases only have a small one.
  'nosolorol.com',
  'edgeent.com',
  'devir.es',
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

async function searchIsbn(isbn13: string): Promise<SearchResult[]> {
  const html = await fetchText(`https://html.duckduckgo.com/html/?q=%22${encodeURIComponent(isbn13)}%22`, 8000);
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
  creators: string;
  published: string;
  language: string;
}

function extractPage(html: string, pageUrl: string, fallbackTitle: string, fallbackSnippet: string): ExtractedPage {
  const product = pickProduct(jsonLdItems(html)) ?? {};
  const rawOffers = product.offers;
  const offers = ((Array.isArray(rawOffers) ? rawOffers[0] : rawOffers) ?? {}) as Record<string, unknown>;
  const brand = (product.brand as Record<string, unknown> | undefined)?.name;
  const publisher = (product.publisher as Record<string, unknown> | undefined)?.name;
  const rawAuthor = product.author;
  const authorNames: string[] = [];
  const collectAuthor = (value: unknown) => {
    if (typeof value === 'string') {
      authorNames.push(value);
    } else if (Array.isArray(value)) {
      value.forEach(collectAuthor);
    } else if (value && typeof value === 'object') {
      const name = (value as Record<string, unknown>).name;
      if (typeof name === 'string') authorNames.push(name);
    }
  };
  collectAuthor(rawAuthor);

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

  const images = Array.from(
    new Set(
      imageCandidates
        .map((src) => {
          try {
            return new URL(src, pageUrl).toString();
          } catch {
            return null;
          }
        })
        .filter((src): src is string => Boolean(src))
        .filter(
          (src) =>
            !/(fachada|logo|banner|sprite|icon|placeholder|pixel_gris|flyout|spinner|loading|transparent|blank|no[-_]?image|no[-_]?cover|1x1|piv|fallback|widget|cta|yourprime|baby-products|1500x150)/i.test(
              src,
            ),
        )
        .filter((src) => /\.(jpe?g|jfif|png|webp|gif)(\?|$)/i.test(src)),
    ),
  );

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
    creators: authorNames.join(', '),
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

function sourceRank(name: string): number {
  if (name === 'todostuslibros.com') return 4;
  if (RPG_SHOPS.some((shop) => name.endsWith(shop))) return 3;
  if (name === 'openlibrary.org' || name === 'books.google.com') return 1;
  return 2;
}

const WATERMARK_HINT = /(marcadas|watermark|watermarked|wm_)/i;

function isWatermarkedCover(url?: string): boolean {
  return Boolean(url && WATERMARK_HINT.test(url));
}

function coverSourcePrior(name: string, url?: string): number {
  return (sourceRank(name) - 1) * 3 - (isWatermarkedCover(url) ? 12 : 0);
}

function pageCoverCandidates(
  page: ExtractedPage,
  sourceName: string,
): CoverCandidate[] {
  // One cover per page. Book galleries also contain footers, logos and back
  // covers; the useful comparison is between providers, not every image.
  return candidatesFromUrls([page.image], sourceName, (url) =>
    coverSourcePrior(sourceName, url),
  );
}

function qualityDescription(value: string): boolean {
  const text = value.trim();
  if (text.length < 40) return false;
  if (
    /(librer[ií]a|desde 1969|env[ií]o|a[ñn]adir al carrito|buy now|add to cart|portada no disponible|out of stock|in stock)/i.test(
      text,
    )
  ) {
    return false;
  }
  return true;
}

function cleanTitle(value: string): string {
  return value
    .replace(/\s*[,|-]\s*ISBN[:\s]+.*$/i, '')
    .replace(/\s*[-–—]\s*97[89][\d-]{10,}.*$/i, '')
    .replace(/\s*\((?:ISBN[^)]*)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function bookScore(book: EnrichedBook): number {
  let score = sourceRank(book.sourceName) * 10;
  if (book.coverUrl) score += 30;
  if (book.creators) score += 15;
  if (book.publisher) score += 5;
  if (book.publishDate) score += 5;
  if (book.language) score += 5;
  if (qualityDescription(book.description)) score += 10;
  return score;
}

function fromLookup(book: BookLookup, isbn13: string): EnrichedBook {
  const sourceName = book.source === 'openlibrary' ? 'openlibrary.org' : 'books.google.com';
  return {
    title: book.title,
    creators: book.authors.join(', '),
    publisher: book.publisher ?? '',
    publishDate: book.publishDate ?? '',
    description: book.description ?? '',
    price: '',
    coverUrl: book.coverUrl,
    coverCandidates: candidatesFromUrls([book.coverUrl], sourceName, (url) =>
      coverSourcePrior(sourceName, url),
    ),
    sourceUrl:
      book.source === 'openlibrary'
        ? `https://openlibrary.org/isbn/${isbn13}`
        : `https://books.google.com/books?vid=ISBN${isbn13}`,
    sourceName,
    isbn13,
    isbn10: isbn10From13(isbn13),
    language: '',
  };
}

function mergeCandidates(candidates: EnrichedBook[], isbn13: string): EnrichedBook {
  const ranked = [...candidates].sort((a, b) => bookScore(b) - bookScore(a));
  const primary = ranked.find((candidate) => candidate.title && candidate.coverUrl) ?? ranked[0];
  const cover =
    ranked.find(
      (candidate) =>
        candidate.coverUrl &&
        !isWatermarkedCover(candidate.coverUrl) &&
        sourceRank(candidate.sourceName) >= 2,
    )?.coverUrl ??
    ranked.find(
      (candidate) => candidate.coverUrl && !isWatermarkedCover(candidate.coverUrl),
    )?.coverUrl ??
    ranked.find((candidate) => candidate.coverUrl)?.coverUrl;
  const creators = ranked.find((candidate) => candidate.creators)?.creators ?? '';
  const description =
    ranked
      .map((candidate) => candidate.description)
      .filter(qualityDescription)
      .sort((a, b) => b.length - a.length)[0] ?? '';
  const publisher =
    ranked.find((candidate) => candidate.publisher)?.publisher ??
    publisherFromIsbn(isbn13);
  const publishDate = ranked.find((candidate) => candidate.publishDate)?.publishDate ?? '';
  const price = ranked.find((candidate) => candidate.price)?.price ?? '';
  const language = ranked.find((candidate) => candidate.language)?.language ?? '';
  const sources = ranked
    .map((candidate) => ({ name: candidate.sourceName, url: candidate.sourceUrl }))
    .filter(
      (source, index, array) =>
        array.findIndex((entry) => entry.name === source.name) === index,
    );
  const coverCandidates = mergeCoverCandidates(
    ...ranked.map((candidate) => candidate.coverCandidates),
  );
  for (const candidate of ranked) {
    if (
      !candidate.coverUrl ||
      coverCandidates.some((entry) => entry.url === candidate.coverUrl)
    ) {
      continue;
    }
    coverCandidates.push({
      url: candidate.coverUrl,
      source: candidate.sourceName,
      position: 0,
      prior: coverSourcePrior(candidate.sourceName, candidate.coverUrl),
    });
  }

  return {
    title: cleanTitle(primary.title) || primary.title,
    creators,
    publisher,
    publishDate,
    description,
    price,
    coverUrl: cover,
    coverCandidates,
    sourceUrl: primary.sourceUrl,
    sourceName: primary.sourceName,
    isbn13,
    isbn10: isbn10From13(isbn13),
    language,
    sources,
  };
}

function isGoodEnough(book: EnrichedBook | null): boolean {
  if (!book) return false;
  if (!book.title || !book.coverUrl || isWatermarkedCover(book.coverUrl)) return false;
  if (sourceRank(book.sourceName) < 2) return false;
  if (!book.creators && !book.publisher) return false;
  return true;
}

async function lookupSpanishIsbn(isbn13: string): Promise<EnrichedBook | null> {
  if (!isbn13.startsWith('97884')) return null;

  const searchHtml = await fetchText(
    `https://www.todostuslibros.com/busquedas?keyword=${encodeURIComponent(isbn13)}`,
    8000,
  );
  if (!searchHtml) return null;

  const links = Array.from(
    searchHtml.matchAll(/href="(https:\/\/www\.todostuslibros\.com\/libros\/[^"]+)"/g),
    (match) => decodeEntities(match[1]),
  );

  const compact = isbn13.replace(/\D/g, '');
  const url = links.find((link) => link.replace(/\D/g, '').includes(compact)) ?? links[0];
  if (!url) return null;

  const html = await fetchText(url, 8000);
  if (!html) return null;

  const page = extractPage(html, url, '', '');
  if (!page.title || !page.image) return null;

  return {
    title: page.title,
    creators: page.creators,
    publisher: page.publisher || page.brand || publisherFromIsbn(isbn13),
    publishDate: page.published ? page.published.slice(0, 10) : '',
    description: page.description,
    price: page.price,
    coverUrl: page.image,
    coverCandidates: pageCoverCandidates(page, 'todostuslibros.com'),
    sourceUrl: url,
    sourceName: 'todostuslibros.com',
    isbn13,
    isbn10: isbn10From13(isbn13),
    language: page.language,
    sources: [{ name: 'todostuslibros.com', url }],
  };
}

const CACHE_PREFIX = 'libib.enrichment.v4.';
const GOOD_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const INCOMPLETE_TTL_MS = 24 * 60 * 60 * 1000;

async function readCache(isbn13: string): Promise<EnrichedBook | null> {
  try {
    const raw = await AsyncStorage.getItem(`${CACHE_PREFIX}${isbn13}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: number; book?: EnrichedBook };
    if (!parsed.at || !parsed.book) return null;
    const ttl = isGoodEnough(parsed.book) ? GOOD_TTL_MS : INCOMPLETE_TTL_MS;
    if (Date.now() - parsed.at > ttl) return null;
    return parsed.book;
  } catch {
    return null;
  }
}

async function writeCache(isbn13: string, book: EnrichedBook): Promise<void> {
  try {
    await AsyncStorage.setItem(
      `${CACHE_PREFIX}${isbn13}`,
      JSON.stringify({ at: Date.now(), book }),
    );
  } catch {
    // Cache is best-effort.
  }
}

async function searchWebCandidates(isbn13: string): Promise<EnrichedBook[]> {
  const results = await searchIsbn(isbn13);
  if (results.length === 0) return [];

  // Prefer known RPG shops; a marketplace result is still useful when it is
  // the only one, but it often carries a UI image instead of the cover.
  const preferred = results.filter((result) => result.score > 0);
  const selected = (preferred.length ? preferred : results).slice(0, 4);

  const pages = await Promise.all(
    selected.map(async (result) => {
      const html = await fetchText(result.url, 8000);
      if (!html) return null;

      const page = extractPage(html, result.url, result.title, result.snippet);
      if (!page.title && !page.image) return null;
      return { result, page };
    }),
  );

  return pages
    .filter((entry): entry is { result: SearchResult; page: ExtractedPage } => entry !== null)
    .map(({ result, page }) => ({
      title: page.title || result.title,
      creators: page.creators,
      publisher: page.publisher || page.brand || publisherFromIsbn(isbn13),
      publishDate: page.published ? page.published.slice(0, 10) : '',
      description: page.description || result.snippet,
      price: page.price,
      coverUrl: page.image,
      coverCandidates: pageCoverCandidates(page, result.host),
      sourceUrl: result.url,
      sourceName: result.host,
      isbn13,
      isbn10: isbn10From13(isbn13),
      language: page.language,
    }));
}

export async function resolveExternalBook(isbn13: string): Promise<EnrichedBook | null> {
  const cached = await readCache(isbn13);
  if (cached) return cached;

  const [direct, lookup] = await Promise.allSettled([
    lookupSpanishIsbn(isbn13),
    lookupOpenLibraryByIsbn(isbn13),
  ]);

  const candidates: EnrichedBook[] = [];
  if (direct.status === 'fulfilled' && direct.value) candidates.push(direct.value);
  if (lookup.status === 'fulfilled' && lookup.value) {
    candidates.push(fromLookup(lookup.value, isbn13));
  }

  let merged = candidates.length > 0 ? mergeCandidates(candidates, isbn13) : null;

  // Web search is the expensive layer. Only spend it when the direct/ISBN
  // providers did not give a retailer-quality cover plus core fields.
  if (!isGoodEnough(merged)) {
    const webCandidates = await searchWebCandidates(isbn13);
    candidates.push(...webCandidates);
    if (candidates.length > 0) merged = mergeCandidates(candidates, isbn13);
  }

  if (!merged) return null;
  await writeCache(isbn13, merged);
  return merged;
}
