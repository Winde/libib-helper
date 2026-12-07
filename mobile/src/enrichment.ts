import AsyncStorage from '@react-native-async-storage/async-storage';
import { amazonCoverUrl, amazonProductUrl } from './adapters/amazon';
import { candidatesFromUrls, mergeCoverCandidates } from './adapters/covers';
import { searchShops } from './adapters/shopSearch';
import type { CoverCandidate } from './adapters/types';
import {
  imageMatchScore,
  isPlaceholderCoverUrl,
  isUsableCoverImageUrl,
} from './coverFilters';
import {
  lookupGoodreadsByIsbn,
  lookupOpenLibraryByIsbn,
  type BookLookup,
} from './lookup';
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
  /**
   * A provider matched by ISBN/title only to supply cover art. Its title and
   * other fields must never be used as metadata; a fuzzy title match is not
   * trustworthy enough for the item record.
   */
  coverOnly?: boolean;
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
  'quinto-elemento.es',
  // Spanish RPG publishers/shops: they usually publish an unwatermarked
  // front cover even when the ISBN databases only have a small one.
  'nosolorol.com',
  'edgeent.com',
  'devir.es',
  'grupoquorum.com',
  'vaporvell.cat',
  // These shops publish a clean front image and are checked directly too;
  // they are listed here so a general web result also gets the higher rank.
  'kartele33.es',
  'philibertnet.com',
  'atlanticajuegos.com',
  'jokercomics.es',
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
  /** Every plausible product image on the page, primary first. */
  images?: string[];
  price: string;
  brand: string;
  publisher: string;
  creators: string;
  published: string;
  language: string;
}

function extractPage(
  html: string,
  pageUrl: string,
  fallbackTitle: string,
  fallbackSnippet: string,
  expectedIsbn?: string,
): ExtractedPage {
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

  // The social/structured image is normally the product; the <img> tags also
  // include sidebars, recommendations and footers. Keep the metadata image
  // first and only fall back to a body image that names this ISBN or title.
  const primaryCandidates: string[] = [];
  const ogImage = meta(html, 'og:image');
  if (ogImage) primaryCandidates.push(ogImage);

  const ldImage = product.image;
  if (typeof ldImage === 'string') primaryCandidates.push(ldImage);
  if (Array.isArray(ldImage)) {
    for (const entry of ldImage) {
      if (typeof entry === 'string') primaryCandidates.push(entry);
      else if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).url === 'string') {
        primaryCandidates.push((entry as Record<string, unknown>).url as string);
      }
    }
  }

  const imageCandidates: string[] = [];
  const imgPattern = /<img[^>]+(?:src|data-src|data-image)=["']([^"']+)["']/gi;
  let imgMatch: RegExpExecArray | null;
  while ((imgMatch = imgPattern.exec(html))) imageCandidates.push(decodeEntities(imgMatch[1]));

  const absolute = (src: string): string | null => {
    try {
      return new URL(src, pageUrl).toString();
    } catch {
      return null;
    }
  };
  const resolvedPrimary = primaryCandidates
    .map(absolute)
    .filter((src): src is string => typeof src === 'string' && isUsableCoverImageUrl(src));
  const primaryImage = resolvedPrimary[0];
  const images = Array.from(
    new Set(
      [...primaryCandidates, ...imageCandidates]
        .map(absolute)
        .filter((src): src is string => typeof src === 'string' && isUsableCoverImageUrl(src)),
    ),
  );

  const pageTitle = decodeEntities(title) || fallbackTitle;
  let image: string | undefined = primaryImage;
  if (!image) {
    const matching = images
      .map((src) => ({
        src,
        match: imageMatchScore(src, { isbn: expectedIsbn, title: pageTitle }),
      }))
      .filter((entry) => entry.match > 0)
      .sort((a, b) => b.match - a.match);
    image = matching[0]?.src;
  }
  if (!image && images.length === 1) image = images[0];

  let hostname = '';
  try {
    hostname = new URL(pageUrl).hostname.toLowerCase();
  } catch {
    // Keep the generic path when the page URL is malformed.
  }
  const isLibreriaProteo = /(^|\.)libreriaproteo\.com$/.test(hostname);
  const isExpectedLibreriaCover = (src: string): boolean => {
    const prefix = expectedIsbn?.replace(/\D/g, '').slice(0, 12);
    if (!prefix) return false;
    try {
      const parsed = new URL(src);
      if (!/(^|\.)libreriaproteo\.com$/i.test(parsed.hostname)) return false;
      if (!/\/97[89]\d{9,10}\.(?:jpe?g|png)(?:\?|$)/i.test(parsed.pathname)) return false;
      return src.includes(prefix);
    } catch {
      return false;
    }
  };

  // Libreria Proteo's social image is the shop facade and its fallbacks are
  // an IE upgrade banner and a decorative weather vane. Only the ISBN-named
  // cover under /portadas/ is a real product image.
  if (isLibreriaProteo) {
    image = images.find(isExpectedLibreriaCover);
  }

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
    images: images.slice(0, 8),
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
  if (name === 'goodreads.com') return 3;
  if (name === 'amazon.com') return 3;
  if (RPG_SHOPS.some((shop) => name.endsWith(shop))) return 3;
  if (name === 'openlibrary.org' || name === 'books.google.com') return 1;
  return 2;
}

const WATERMARK_HINT = /(marcadas|watermark|watermarked|wm_)/i;

/**
 * CEGAL's `marcadas` images are not watermarked covers: for books without
 * artwork they are a gray TODOSTUSLIBROS.COM placeholder. The shared filter
 * also catches "imagen no disponible" cards, magazine "defecto" images,
 * Goodreads social cards and hot-link logos. A placeholder must never enter
 * the candidate list, because the silhouette scorer rates a flat gray
 * rectangle as a good cover.
 */
function isPlaceholderCover(url?: string): boolean {
  return isPlaceholderCoverUrl(url);
}

function isWatermarkedCover(url?: string): boolean {
  return Boolean(url && (WATERMARK_HINT.test(url) || isPlaceholderCover(url)));
}

/**
 * Shops illustrate an RPG book with a perspective mockup that includes the
 * spine, which is not a usable front cover. Amazon's main product image is a
 * flat scan, so it is a good second opinion when the web layer only produced
 * a single image. The result is a cover candidate, not a metadata source: the
 * title and creators keep coming from the book providers and shops.
 */
async function lookupAmazonCover(isbn13: string): Promise<CoverCandidate | undefined> {
  const isbn10 = isbn10From13(isbn13);
  if (!isbn10) return undefined;

  const html = await fetchText(amazonProductUrl(isbn10), 8000);
  if (!html) return undefined;

  const url = amazonCoverUrl(html);
  if (!url || isWatermarkedCover(url)) return undefined;

  return {
    url,
    source: 'amazon.com',
    position: 0,
    prior: coverSourcePrior('amazon.com', url),
  };
}

const COVER_FIRST_SHOPS = [
  'kartele33.es',
  'quinto-elemento.es',
  'atlanticajuegos.com',
  'nosolorol.com',
  'philibertnet.com',
  'jokercomics.es',
];

function coverSourcePrior(name: string, url?: string): number {
  const shopBonus = COVER_FIRST_SHOPS.some((shop) => name.endsWith(shop)) ? 4 : 0;
  return (sourceRank(name) - 1) * 3 + shopBonus - (isWatermarkedCover(url) ? 12 : 0);
}

function pageCoverCandidates(
  page: ExtractedPage,
  sourceName: string,
  isbn13?: string,
  title?: string,
): CoverCandidate[] {
  // One cover per page: the gallery also contains back covers, interiors and
  // recommendations, and comparing providers is more useful than comparing
  // every thumbnail on one page.
  if (page.image && !isPlaceholderCover(page.image)) {
    return candidatesFromUrls([page.image], sourceName, (url) =>
      coverSourcePrior(sourceName, url) + 2,
    );
  }

  const matching = (page.images ?? [])
    .filter((url) => !isPlaceholderCover(url))
    .map((url) => ({
      url,
      match: imageMatchScore(url, { isbn: isbn13, title }),
    }))
    .filter((entry) => entry.match > 0)
    .sort((a, b) => b.match - a.match);

  // A single unverifiable image is usually the only product image on a small
  // retailer page; several unverifiable images are sidebars and galleries.
  const fallback =
    matching[0]?.url ??
    ((page.images?.length ?? 0) === 1 ? page.images?.[0] : undefined);
  if (!fallback) return [];
  return candidatesFromUrls([fallback], sourceName, (url) =>
    coverSourcePrior(sourceName, url) + 2,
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
  if (book.coverUrl && !isWatermarkedCover(book.coverUrl)) score += 30;
  if (book.creators) score += 15;
  if (book.publisher) score += 5;
  if (book.publishDate) score += 5;
  if (book.language) score += 5;
  if (qualityDescription(book.description)) score += 10;
  return score;
}

function lookupSourceName(book: BookLookup): string {
  if (book.source === 'openlibrary') return 'openlibrary.org';
  if (book.source === 'goodreads') return 'goodreads.com';
  return 'books.google.com';
}

function lookupSourceUrl(book: BookLookup, isbn13: string): string {
  if (book.sourceUrl) return book.sourceUrl;
  if (book.source === 'openlibrary') return `https://openlibrary.org/isbn/${isbn13}`;
  if (book.source === 'goodreads') {
    return `https://www.goodreads.com/book/isbn/${isbn13}`;
  }
  return `https://books.google.com/books?vid=ISBN${isbn13}`;
}

function fromLookup(book: BookLookup, isbn13: string): EnrichedBook {
  const sourceName = lookupSourceName(book);
  const coverUrl = isWatermarkedCover(book.coverUrl) ? undefined : book.coverUrl;
  return {
    title: book.title,
    creators: book.authors.join(', '),
    publisher: book.publisher ?? '',
    publishDate: book.publishDate ?? '',
    description: book.description ?? '',
    price: '',
    coverUrl,
    coverCandidates: candidatesFromUrls([coverUrl], sourceName, (url) =>
      coverSourcePrior(sourceName, url),
    ),
    sourceUrl: lookupSourceUrl(book, isbn13),
    sourceName,
    isbn13,
    isbn10: isbn10From13(isbn13),
    language: '',
  };
}

function mergeCandidates(candidates: EnrichedBook[], isbn13: string): EnrichedBook {
  const ranked = [...candidates].sort((a, b) => bookScore(b) - bookScore(a));
  // Cover-only providers (the direct shop search) may match a fuzzy title to
  // find art; that match must never become the item's title, creators or any
  // other metadata. Only the cover pool sees those candidates.
  const metadata = ranked.filter((candidate) => !candidate.coverOnly);
  const primary =
    metadata.find(
      (candidate) =>
        candidate.title && candidate.coverUrl && !isWatermarkedCover(candidate.coverUrl),
    ) ??
    metadata[0] ??
    ranked[0];
  const rankedCovers = mergeCoverCandidates(
    ...ranked.map((candidate) =>
      (candidate.coverCandidates ?? []).filter((entry) => !isWatermarkedCover(entry.url)),
    ),
  )
    .filter((entry) => !isWatermarkedCover(entry.url))
    .sort((a, b) => (b.prior ?? 0) - (a.prior ?? 0));
  const cover =
    rankedCovers[0]?.url ??
    ranked.find(
      (candidate) => candidate.coverUrl && !isWatermarkedCover(candidate.coverUrl),
    )?.coverUrl;
  const creators = metadata.find((candidate) => candidate.creators)?.creators ?? '';
  const description =
    metadata
      .map((candidate) => candidate.description)
      .filter(qualityDescription)
      .sort((a, b) => b.length - a.length)[0] ?? '';
  const publisher =
    metadata.find((candidate) => candidate.publisher)?.publisher ??
    publisherFromIsbn(isbn13);
  const publishDate = metadata.find((candidate) => candidate.publishDate)?.publishDate ?? '';
  const price = metadata.find((candidate) => candidate.price)?.price ?? '';
  const language = metadata.find((candidate) => candidate.language)?.language ?? '';
  const sources = metadata
    .map((candidate) => ({ name: candidate.sourceName, url: candidate.sourceUrl }))
    .filter(
      (source, index, array) =>
        array.findIndex((entry) => entry.name === source.name) === index,
    );
  const coverCandidates = mergeCoverCandidates(
    ...ranked.map((candidate) => candidate.coverCandidates),
  ).filter((candidate) => !isWatermarkedCover(candidate.url));
  for (const candidate of ranked) {
    if (
      !candidate.coverUrl ||
      isWatermarkedCover(candidate.coverUrl) ||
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

  const hasMetadata = metadata.length > 0;
  return {
    title: hasMetadata ? cleanTitle(primary.title) || primary.title : '',
    creators,
    publisher,
    publishDate,
    description,
    price,
    coverUrl: cover,
    coverCandidates,
    sourceUrl: hasMetadata ? primary.sourceUrl : '',
    sourceName: hasMetadata ? primary.sourceName : '',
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

  const page = extractPage(html, url, '', '', isbn13);
  if (!page.title) return null;

  const coverUrl = isPlaceholderCover(page.image) ? undefined : page.image;

  return {
    title: page.title,
    creators: page.creators,
    publisher: page.publisher || page.brand || publisherFromIsbn(isbn13),
    publishDate: page.published ? page.published.slice(0, 10) : '',
    description: page.description,
    price: page.price,
    coverUrl,
    coverCandidates: pageCoverCandidates(page, 'todostuslibros.com', isbn13, page.title),
    sourceUrl: url,
    sourceName: 'todostuslibros.com',
    isbn13,
    isbn10: isbn10From13(isbn13),
    language: page.language,
    sources: [{ name: 'todostuslibros.com', url }],
  };
}

const CACHE_PREFIX = 'libib.enrichment.v7.';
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

/**
 * A cover picker is an explicit fresh request: an old incomplete lookup must
 * not hide a cover that providers have learned since. Only the enrichment
 * cache is cleared; nothing else is touched.
 */
export async function clearEnrichmentCache(isbn13: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(`${CACHE_PREFIX}${isbn13}`);
  } catch {
    // Cache is best-effort.
  }
}

/**
 * Looks on the shops whose search pages expose a full-size product image.
 * These results carry no metadata (the search card has only a title), so they
 * contribute cover candidates, not the primary book record.
 */
async function lookupShopCovers(
  isbn13: string,
  title?: string,
): Promise<EnrichedBook[]> {
  const hits = await searchShops(isbn13, title);
  return hits
    .filter((hit) => !isPlaceholderCover(hit.image))
    .map((hit) => ({
      // The shop title is only a matching hint. Using it as the item title
      // would let a fuzzy match leak into metadata; the cover itself is shown
      // to the user, who can accept or reject it.
      title: '',
      creators: '',
      publisher: '',
      publishDate: '',
      description: '',
      price: '',
      coverUrl: hit.image,
      coverCandidates: candidatesFromUrls([hit.image], hit.host, (url) =>
        coverSourcePrior(hit.host, url) + 2,
      ),
      sourceUrl: hit.url,
      sourceName: hit.host,
      isbn13,
      isbn10: isbn10From13(isbn13),
      coverOnly: true,
    }));
}

/**
 * Cover-only fallback for a barcode that is not an ISBN (some Spanish RPG
 * products carry a publisher EAN). The shop search can still match it by its
 * digits or by the item's known shelf title.
 */
export async function resolveShopCoverCandidates(
  query: string,
  title?: string,
): Promise<CoverCandidate[]> {
  const books = await lookupShopCovers(query, title);
  return mergeCoverCandidates(...books.map((book) => book.coverCandidates)).filter(
    (candidate) => !isWatermarkedCover(candidate.url),
  );
}

async function searchWebCandidates(isbn13: string): Promise<EnrichedBook[]> {
  const results = await searchIsbn(isbn13);
  if (results.length === 0) return [];

  // Known RPG shops are ranked first by the search, but they are not the only
  // useful pages: a bookstore, eBay listing or Amazon page can carry the flat
  // cover when the shop only has a perspective mockup. Take the top results
  // overall instead of dropping every non-shop hit.
  const selected = results.slice(0, 4);

  const pages = await Promise.all(
    selected.map(async (result) => {
      const html = await fetchText(result.url, 8000);
      if (!html) return null;

      const page = extractPage(html, result.url, result.title, result.snippet, isbn13);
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
      coverUrl: isPlaceholderCover(page.image) ? undefined : page.image,
      coverCandidates: pageCoverCandidates(page, result.host, isbn13, page.title || result.title),
      sourceUrl: result.url,
      sourceName: result.host,
      isbn13,
      isbn10: isbn10From13(isbn13),
      language: page.language,
    }));
}

export async function resolveExternalBook(
  isbn13: string,
  options: { title?: string } = {},
): Promise<EnrichedBook | null> {
  const cached = await readCache(isbn13);
  if (cached) return cached;

  const [direct, lookup, shops] = await Promise.allSettled([
    lookupSpanishIsbn(isbn13),
    lookupOpenLibraryByIsbn(isbn13),
    lookupShopCovers(isbn13, options.title),
  ]);

  const candidates: EnrichedBook[] = [];
  if (direct.status === 'fulfilled' && direct.value) candidates.push(direct.value);
  if (lookup.status === 'fulfilled' && lookup.value) {
    candidates.push(fromLookup(lookup.value, isbn13));
  }
  const isbnShopCandidates = shops.status === 'fulfilled' ? shops.value : [];
  candidates.push(...isbnShopCandidates);

  let merged = candidates.length > 0 ? mergeCandidates(candidates, isbn13) : null;

  // Goodreads is the first fallback: it is cheap, gives an ISBN-exact book and
  // often has a cover when the ISBN databases only know the title. Only when
  // it cannot supply a usable cover do we spend the web search.
  if (!isGoodEnough(merged)) {
    const goodreads = await lookupGoodreadsByIsbn(isbn13);
    if (goodreads) candidates.push(fromLookup(goodreads, isbn13));
    if (candidates.length > 0) merged = mergeCandidates(candidates, isbn13);
  }

  // A barcode-only scan has no title while the parallel shop search runs, so
  // shops that match by title (Nosolorol) only become reachable now, and an
  // item found by one shop can reveal a better image at another shop. Skip
  // the second pass when the caller already supplied a title.
  if (!options.title && isbnShopCandidates.length <= 1 && merged?.title) {
    const titleShopCandidates = await lookupShopCovers(isbn13, merged.title);
    if (titleShopCandidates.length) {
      candidates.push(...titleShopCandidates);
      merged = mergeCandidates(candidates, isbn13);
    }
  }

  if (!isGoodEnough(merged)) {
    const webCandidates = await searchWebCandidates(isbn13);
    candidates.push(...webCandidates);
    if (candidates.length > 0) merged = mergeCandidates(candidates, isbn13);
  }

  // A single candidate is usually one shop's perspective mockup. Add Amazon's
  // flat product scan so the cover picker has a real front cover to compare.
  if (merged && (merged.coverCandidates?.length ?? 0) < 2) {
    const amazon = await lookupAmazonCover(isbn13);
    if (amazon) {
      merged.coverCandidates = mergeCoverCandidates(merged.coverCandidates, [amazon]);
      if (!merged.coverUrl) merged.coverUrl = amazon.url;
    }
  }

  if (!merged) return null;
  // A known title from the shelf is safe to use when every provider was
  // cover-only; it is not a fuzzy shop title, and it lets the cover chooser
  // keep the shop candidates for an existing item.
  if (!merged.title && options.title) merged.title = options.title;
  // Do not cache a cover-only answer: a later barcode scan deserves a fresh
  // metadata lookup instead of inheriting the shelf title from this request.
  if (merged.sourceName || merged.creators || merged.publisher || merged.description) {
    await writeCache(isbn13, merged);
  }
  return merged;
}
