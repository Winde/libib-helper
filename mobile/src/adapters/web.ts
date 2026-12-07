import { imageMatchScore, isUsableCoverImageUrl } from '../coverFilters';
import { languageLabel } from '../tags';

export interface SearchResult {
  url: string;
  title: string;
  snippet: string;
  host: string;
  score: number;
}

export interface ExtractedPage {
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

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  copy: '©',
  reg: '®',
  trade: '™',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  ntilde: 'ñ',
  Ntilde: 'Ñ',
  uuml: 'ü',
  Uuml: 'Ü',
  iquest: '¿',
  iexcl: '¡',
  ordf: 'ª',
  ordm: 'º',
  laquo: '«',
  raquo: '»',
  middot: '·',
};

export function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCodePoint(Number(num)))
    .replace(/&([a-z]+);/gi, (_, name: string) => ENTITIES[name.toLowerCase()] ?? `&${name};`);
}

export function stripTags(value: string): string {
  return decodeEntities(value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
}

function meta(html: string, property: string): string | undefined {
  const patterns = [
    new RegExp(
      `<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']*)["']`,
      'i',
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${property}["']`,
      'i',
    ),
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
              if (graph && typeof graph === 'object') {
                items.push(graph as Record<string, unknown>);
              }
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

function pickProduct(
  items: Record<string, unknown>[],
): Record<string, unknown> | undefined {
  for (const item of items) {
    const rawType = item['@type'];
    const type = (Array.isArray(rawType) ? rawType : [rawType]).join(' ').toLowerCase();
    if (type.includes('product') || type.includes('book')) return item;
  }
  return items[0];
}

export async function fetchText(
  url: string,
  timeoutMs = 12000,
  headers: Record<string, string> = {},
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        ...headers,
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

export async function fetchJson(
  url: string,
  timeoutMs = 9000,
  headers: Record<string, string> = {},
): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', ...headers },
    });
    if (!response.ok) return null;
    return (await response.json()) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function hostMatches(host: string, preferred: string): boolean {
  return host === preferred || host.endsWith(`.${preferred}`);
}

/**
 * Searches DuckDuckGo for an exact phrase and scores domains by preference.
 * `query` should not include quotes; they are added for the exact match.
 */
export async function searchWeb(
  query: string,
  preferredHosts: string[],
): Promise<SearchResult[]> {
  const html = await fetchText(
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent(`"${query}"`)}`,
  );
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

      const shopIndex = preferredHosts.findIndex((shop) => hostMatches(host, shop));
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

export function extractPage(
  html: string,
  pageUrl: string,
  fallbackTitle: string,
  fallbackSnippet: string,
  expectedIsbn?: string,
): ExtractedPage {
  const product = pickProduct(jsonLdItems(html)) ?? {};
  const rawOffers = product.offers;
  const offers = ((Array.isArray(rawOffers) ? rawOffers[0] : rawOffers) ?? {}) as Record<
    string,
    unknown
  >;
  const rawBrand = product.brand;
  const brand =
    typeof rawBrand === 'string'
      ? rawBrand
      : (rawBrand as Record<string, unknown> | undefined)?.name;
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
    meta(html, 'og:title') ||
    meta(html, 'twitter:title') ||
    stripTags(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '') ||
    fallbackTitle;

  const description =
    meta(html, 'og:description') ||
    meta(html, 'description') ||
    meta(html, 'twitter:description') ||
    (typeof product.description === 'string' ? stripTags(product.description) : '') ||
    fallbackSnippet;

  // The social/structured image is normally the product, while the <img>
  // tags on a shop page also contain sidebars, recommendations and footers.
  // Keep the metadata image first and only fall back to a body image that
  // names this ISBN or title.
  const primaryCandidates: string[] = [];
  const ogImage = meta(html, 'og:image');
  if (ogImage) primaryCandidates.push(ogImage);

  const ldImage = product.image;
  if (typeof ldImage === 'string') primaryCandidates.push(ldImage);
  if (Array.isArray(ldImage)) {
    for (const entry of ldImage) {
      if (typeof entry === 'string') primaryCandidates.push(entry);
      else if (
        entry &&
        typeof entry === 'object' &&
        typeof (entry as Record<string, unknown>).url === 'string'
      ) {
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
  let image = primaryImage;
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
  // A page with a single image and no metadata image is usually a small
  // retailer card; with several candidates, an unverifiable one is most
  // likely a sidebar or a recommendation.
  if (!image && images.length === 1) image = images[0];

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
