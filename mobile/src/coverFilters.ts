/**
 * URL-level filters shared by the lookup providers. A "no cover" page often
 * points at a shop logo, a grey placeholder or an ad banner; those must never
 * reach the silhouette scorer, because a flat placeholder scores like a cover.
 */
export const COVER_PLACEHOLDER_HINT =
  /(?:static\.cegal\.es\/imagenes\/marcadas\/|todostuslibros\.com\/img\/|marcadas|nophoto|no[-_ ]?cover|no[-_ ]?image|no[-_ ]?photo|pixel_gris|blank_box|goodreads_wide|gr-assets\.com\/assets\/(?:facebook|nophoto)\/|assets\/facebook|defecto\d|sin[-_ ]?imagen|imagen[-_ ]?no[-_ ]?disponible|portada[-_ ]?no[-_ ]?disponible|es[-_]default|image_loading|placeholder|spacer|1x1|ie8-panel|warning[_ -]?bar|veleta|evento-|fachada|flyout|spinner|yourprime|baby-products|1500x150|eltercerpiso|\/img\/l\/|\/img\/ets_|\/themes\/|\/modules\/(?:payment|blockreassurance|nsr_|nosolorol_app|ps_|ambjolisearch|prestashop|themeconfigurator|productcomments|ps_searchbar))/i;

/**
 * Shops that answer a hot-linked image request with a logo or an AdSense /
 * Tag Manager advert instead of the product. Even a URL named after the ISBN
 * is not trustworthy on these hosts.
 */
const BAD_COVER_HOST =
  /(?:^|\.)(?:pictures\.abebooks\.com|assets\.prod\.abebookscdn\.com|cdn\.agapea\.com)$/i;

const COVER_IMAGE_PATH = /\.(jpe?g|jfif|png|webp|gif|avif)(?:\?|$)/i;
const SITE_CHROME = /(?:logo|banner|sprite|icon)/i;

const TITLE_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'del',
  'las',
  'los',
  'una',
  'uno',
  'por',
  'que',
  'con',
  'edition',
  'edicion',
  'edición',
  'libro',
  'book',
  'roleplaying',
  'game',
  'rpg',
  'vol',
  'volume',
]);

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function isPlaceholderCoverUrl(url?: string): boolean {
  if (!url) return true;
  if (COVER_PLACEHOLDER_HINT.test(url)) return true;
  const host = hostOf(url);
  return Boolean(host && BAD_COVER_HOST.test(host));
}

export function isUsableCoverImageUrl(url?: string): boolean {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  if (!COVER_IMAGE_PATH.test(url)) return false;
  if (SITE_CHROME.test(url)) return false;
  return !isPlaceholderCoverUrl(url);
}

/** Meaningful title words, lowercased and de-accented, for URL slug matches. */
export function titleTokens(title: string | undefined): string[] {
  if (!title) return [];
  const normalized = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return Array.from(
    new Set(
      normalized
        .split(' ')
        .filter((token) => token.length >= 3 && !TITLE_STOPWORDS.has(token)),
    ),
  );
}

function normalizedUrl(url: string): string {
  return url
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-');
}

/**
 * How strongly an image URL belongs to this item. Providers often put the
 * ISBN or the title slug in the file name; sidebar images and "related
 * products" do not match either.
 */
export function imageMatchScore(
  url: string,
  options: { isbn?: string; title?: string } = {},
): number {
  if (!isUsableCoverImageUrl(url)) return -100;

  let score = 0;
  const compact = normalizedUrl(url);

  const isbnPrefix = options.isbn?.replace(/\D/g, '').slice(0, 12);
  if (isbnPrefix && compact.includes(isbnPrefix)) score += 12;

  for (const token of titleTokens(options.title)) {
    if (compact.includes(token)) score += 4;
  }

  if (/(?:large_default|thickbox|product_main|large|grande|full|cover|portada)/i.test(url)) {
    score += 3;
  }
  if (/(?:home_default|small|thumb|medium|300x300|1500x150|_ss|_sl)/i.test(url)) {
    score -= 4;
  }
  return score;
}
