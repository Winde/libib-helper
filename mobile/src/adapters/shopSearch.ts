import { imageMatchScore, isUsableCoverImageUrl, isPlaceholderCoverUrl } from '../coverFilters';
import { normalizeTitle, titleWords } from './titles';
import { fetchText } from './web';

export interface ShopSearchHit {
  url: string;
  host: string;
  title: string;
  /** The full-size product image exposed by the shop's search results. */
  image: string;
  /** The surrounding product-card text, used to prove the ISBN matches. */
  text: string;
}

interface ShopDefinition {
  host: string;
  search: (query: string) => string;
  /**
   * PrestaShop answers `&ajax=1` with a JSON list of products, including the
   * product reference and the full-size cover. This is much more reliable
   * than the rendered search page, which can show a "no products" notice even
   * when the search matched an item.
   */
  ajaxSearch?: (query: string) => string;
}

/**
 * Shops that answer a search request with product data. They are checked
 * directly, so cover lookup does not depend on a general search engine being
 * available or ranking the right shop first.
 */
const SHOPS: ShopDefinition[] = [
  {
    host: 'kartele33.es',
    search: (query) =>
      `https://www.kartele33.es/buscar?controller=search&s=${encodeURIComponent(query)}`,
    ajaxSearch: (query) =>
      `https://www.kartele33.es/buscar?controller=search&s=${encodeURIComponent(query)}&ajax=1`,
  },
  {
    host: 'quinto-elemento.es',
    search: (query) =>
      `https://quinto-elemento.es/es/busqueda?s=${encodeURIComponent(query)}`,
    ajaxSearch: (query) =>
      `https://quinto-elemento.es/es/busqueda?s=${encodeURIComponent(query)}&ajax=1`,
  },
  {
    host: 'atlanticajuegos.com',
    search: (query) =>
      `https://www.atlanticajuegos.com/es/busqueda?s=${encodeURIComponent(query)}`,
    ajaxSearch: (query) =>
      `https://www.atlanticajuegos.com/es/busqueda?s=${encodeURIComponent(query)}&ajax=1`,
  },
  {
    host: 'nosolorol.com',
    search: (query) =>
      `https://www.nosolorol.com/buscar?controller=search&s=${encodeURIComponent(query)}`,
    ajaxSearch: (query) =>
      `https://www.nosolorol.com/buscar?controller=search&s=${encodeURIComponent(query)}&ajax=1`,
  },
  {
    host: 'philibertnet.com',
    search: (query) =>
      `https://www.philibertnet.com/en/search?search_query=${encodeURIComponent(query)}`,
  },
];

function resolveUrl(value: string, base: string): string | undefined {
  try {
    return new URL(value, base).toString();
  } catch {
    return undefined;
  }
}

function decode(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCodePoint(Number(num)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function titleFromImage(image: string): string {
  try {
    const name = decodeURIComponent(new URL(image).pathname.split('/').pop() ?? '');
    return decode(
      name
        .replace(/\.[a-z0-9]+$/i, '')
        .replace(/-\d{10,14}$/i, '')
        .replace(/[-_]+/g, ' '),
    );
  } catch {
    return '';
  }
}

function nearestLink(html: string, index: number): string | undefined {
  const before = html.slice(Math.max(0, index - 2200), index);
  const matches = [...before.matchAll(/<a[^>]+href\s*=\s*["']([^"']+)["']/gi)];
  const href = matches[matches.length - 1]?.[1];
  return href ? decode(href) : undefined;
}

function nearestAlt(html: string, index: number): string | undefined {
  const around = html.slice(Math.max(0, index - 300), index + 900);
  const alt = around.match(/<img[^>]+alt\s*=\s*["']([^"']*)["']/i)?.[1];
  return alt ? decode(alt) : undefined;
}

function isNoResultsPage(html: string): boolean {
  const visible = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');
  return /(?:no hay productos|no se han encontrado|no results|nothing found|no products were found|aucun produit)/i.test(
    visible,
  );
}

/** Text inside the product card, not the search header or navigation. */
function cardText(html: string, index: number): string {
  const markers = [
    'product-miniature',
    'product_item',
    'product-card',
    'product-item',
    'product_list',
  ];
  let start = 0;
  for (const marker of markers) {
    const position = html.lastIndexOf(marker, index);
    // Ignore marker strings inside scripts far above the actual card.
    if (position > 0 && index - position <= 3000) start = Math.max(start, position);
  }
  const from = start > 0 ? start : Math.max(0, index - 700);
  return decode(
    html
      .slice(from, Math.min(html.length, index + 1600))
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' '),
  );
}



/**
 * Extracts the first product card from a PrestaShop, Philibert or generic
 * retailer search page. Search pages are small and server-rendered, so a
 * bounded regex is enough and avoids pulling a DOM parser into the bundle.
 */
export function extractShopHits(html: string, pageUrl: string): ShopSearchHit[] {
  const hits: ShopSearchHit[] = [];
  const seen = new Set<string>();
  const push = (
    image: string | undefined,
    link: string | undefined,
    title: string | undefined,
    index: number,
  ) => {
    if (!image) return;
    if (!isUsableCoverImageUrl(image)) return;
    if (seen.has(image)) return;
    seen.add(image);
    const text = cardText(html, index);
    hits.push({
      url: link ?? pageUrl,
      host: (() => {
        try {
          return new URL(link ?? pageUrl).hostname.replace(/^www\./, '');
        } catch {
          return '';
        }
      })(),
      title: title || titleFromImage(image),
      image,
      text,
    });
  };

  // PrestaShop product cards expose the largest image in this attribute.
  for (const match of html.matchAll(/data-full-size-image-url\s*=\s*["']([^"']+)["']/gi)) {
    const index = match.index ?? 0;
    push(
      resolveUrl(decode(match[1]), pageUrl),
      nearestLink(html, index),
      nearestAlt(html, index),
      index,
    );
  }

  // Philibert's current theme renders the same idea as product-card images.
  for (const match of html.matchAll(
    /<img[^>]+class=["'][^"']*product-card__thumb[^"']*["'][^>]+src=["']([^"']+)["']/gi,
  )) {
    const index = match.index ?? 0;
    push(
      resolveUrl(decode(match[1]), pageUrl),
      nearestLink(html, index),
      nearestAlt(html, index),
      index,
    );
  }

  // Last resort for a simple shop: a product anchor followed by its image.
  for (const match of html.matchAll(
    /<a[^>]+href=["']([^"']+)["'][^>]*>[\s\S]{0,700}?<img[^>]+(?:data-src|data-image|src)=["']([^"']+)["'][^>]*>/gi,
  )) {
    push(
      resolveUrl(decode(match[2]), pageUrl),
      resolveUrl(decode(match[1]), pageUrl),
      nearestAlt(html, match.index ?? 0),
      match.index ?? 0,
    );
  }

  // One hit per product: the first image in a card is the main cover; the
  // following ones are hover images, interiors or alternate views.
  const byProduct = new Map<string, ShopSearchHit>();
  for (const hit of hits) {
    if (!byProduct.has(hit.url)) byProduct.set(hit.url, hit);
  }
  return [...byProduct.values()];
}

interface PrestashopProduct {
  name?: string;
  reference?: string;
  url?: string;
  canonical_url?: string;
  link?: string;
  cover?: {
    large?: { url?: string };
    bySize?: Record<string, { url?: string; width?: number; height?: number }>;
  };
}

function productCover(product: PrestashopProduct): string | undefined {
  const bySize = product.cover?.bySize ?? {};
  return (
    product.cover?.large?.url ??
    bySize.product_main_2x?.url ??
    bySize.product_main?.url ??
    bySize.large_default?.url ??
    bySize.default_xl?.url ??
    bySize.medium_default?.url ??
    bySize.home_default?.url
  );
}

function hitsFromAjax(payload: unknown, host: string, pageUrl: string): ShopSearchHit[] {
  const record = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const products = Array.isArray(record.products) ? record.products : [];
  const hits: ShopSearchHit[] = [];
  const seen = new Set<string>();

  for (const raw of products) {
    const product = raw as PrestashopProduct;
    const image = productCover(product);
    if (!image || !isUsableCoverImageUrl(image) || seen.has(image)) continue;
    seen.add(image);
    const url =
      product.canonical_url ??
      product.url ??
      product.link ??
      resolveUrl(product.link ?? '', pageUrl) ??
      pageUrl;
    hits.push({
      url,
      host,
      title: product.name ?? titleFromImage(image),
      image,
      text: `${product.name ?? ''} ${product.reference ?? ''}`.trim(),
    });
  }
  return hits;
}

/**
 * Words that appear in so many RPG titles that sharing one is not evidence
 * that a shop product is the scanned book.
 */
const GENERIC_TITLE_WORDS = new Set([
  'roleplaying',
  'rpg',
  'sourcebook',
  'supplement',
  'core',
  'handbook',
  'guide',
  'manual',
  'book',
  'libro',
  'juego',
  'juegos',
  'game',
  'games',
  'edition',
  'edicion',
  '5e',
  '5th',
]);

function meaningfulTitleWords(value: string): Set<string> {
  return new Set(titleWords(value).filter((word) => !GENERIC_TITLE_WORDS.has(word)));
}

function matchScore(expectedTitle: string | undefined, hit: ShopSearchHit): number {
  if (!expectedTitle) return 0;
  const left = normalizeTitle(expectedTitle);
  const right = normalizeTitle(hit.title);
  if (left === right && left.length > 0) return 20;

  const expected = meaningfulTitleWords(expectedTitle);
  const actual = meaningfulTitleWords(hit.title);
  let shared = 0;
  let longest = 0;
  for (const word of expected) {
    if (!actual.has(word)) continue;
    shared += 1;
    longest = Math.max(longest, word.length);
  }
  if (shared >= 2) return 10 + shared;
  // A single distinctive word is enough for a short supplement title such as
  // "Máscaras", but not for generic words like "game" or "guide".
  if (shared === 1 && longest >= 5) return 6;
  return imageMatchScore(hit.image, { title: expectedTitle }) >= 8 ? 4 : 0;
}

function chooseHit(
  hits: ShopSearchHit[],
  options: { isbn?: string; title?: string },
): ShopSearchHit | undefined {
  const candidates = hits.filter((hit) => !isPlaceholderCoverUrl(hit.image));
  if (!candidates.length) return undefined;

  // An ISBN search normally has one exact product. If it has several, only
  // accept a card that carries the ISBN or matches the expected title; a
  // page with nothing found often renders unrelated "you may like" cards.
  const isbnDigits = options.isbn?.replace(/\D/g, '');
  const exact = candidates
    .map((hit) => ({
      hit,
      score:
        (isbnDigits && hit.image.includes(isbnDigits) ? 12 : 0) +
        (isbnDigits && hit.text.includes(isbnDigits) ? 12 : 0) +
        // imageMatchScore also rewards "large" in the path; only an ISBN hit
        // (worth 12) is evidence that this card belongs to the scanned code.
        (options.isbn && imageMatchScore(hit.image, { isbn: options.isbn }) >= 12 ? 6 : 0) +
        matchScore(options.title, hit),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  return exact[0]?.hit;
}

async function searchOne(
  shop: ShopDefinition,
  query: string,
  options: { isbn?: string; title?: string },
): Promise<ShopSearchHit | undefined> {
  if (shop.ajaxSearch) {
    const ajaxUrl = shop.ajaxSearch(query);
    const payload = await fetchText(ajaxUrl, 7000);
    if (payload) {
      try {
        const hit = chooseHit(hitsFromAjax(JSON.parse(payload), shop.host, ajaxUrl), options);
        if (hit) return hit;
      } catch {
        // Fall through to the rendered page when the response is not JSON.
      }
    }
  }

  const url = shop.search(query);
  const html = await fetchText(url, 7000);
  if (!html || isNoResultsPage(html)) return undefined;
  return chooseHit(extractShopHits(html, url), options);
}

/**
 * Looks for this ISBN (and optionally its title) on the shops that render
 * product cards server-side. Results are returned without fetching every
 * product page: the cover image is already the full-size product asset.
 */
export async function searchShops(
  isbn13: string | undefined,
  title?: string,
): Promise<ShopSearchHit[]> {
  if (!isbn13) return [];
  const searches = await Promise.all(
    SHOPS.map((shop) => searchOne(shop, isbn13, { isbn: isbn13, title })),
  );
  return searches.filter((hit): hit is ShopSearchHit => Boolean(hit));
}
