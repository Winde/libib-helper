/**
 * Reproduces the RPG cover lookup pipeline from mobile/src/enrichment.ts
 * outside the app, for a list of ISBNs.
 *
 *   node tools/cover_lookup_probe.mjs 9788484211747 9788484211853
 *
 * It performs the same DuckDuckGo ISBN search, the same host ranking, the
 * same page extraction / image filtering and the same final cover choice as
 * resolveExternalBook(). Pixel scoring (coverScore.ts) needs the device image
 * pipeline, so this probe prints the candidates and their ordering priors
 * instead of the silhouette score.
 */

const RPG_SHOPS = [
  'todostuslibros.com',
  'quinto-elemento.es',
  'nosolorol.com',
  'edgeent.com',
  'devir.es',
  'grupoquorum.com',
  'vaporvell.cat',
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

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(value) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&([a-z]+);/gi, (_, name) => ENTITIES[name.toLowerCase()] ?? `&${name};`);
}

function stripTags(value) {
  return decodeEntities(value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
}

function meta(html, property) {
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

function jsonLdItems(html) {
  const items = [];
  const pattern = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = pattern.exec(html))) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const entry of list) {
        if (entry && typeof entry === 'object') {
          if (Array.isArray(entry['@graph'])) {
            for (const graph of entry['@graph']) {
              if (graph && typeof graph === 'object') items.push(graph);
            }
          } else {
            items.push(entry);
          }
        }
      }
    } catch {
      // Ignore broken JSON-LD blocks.
    }
  }
  return items;
}

function pickProduct(items) {
  for (const item of items) {
    const rawType = item['@type'];
    const type = (Array.isArray(rawType) ? rawType : [rawType]).join(' ').toLowerCase();
    if (type.includes('product') || type.includes('book')) return item;
  }
  return items[0];
}

async function fetchText(url, timeoutMs = 12000) {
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

function extractPage(html, pageUrl, fallbackTitle, fallbackSnippet, expectedIsbn) {
  const product = pickProduct(jsonLdItems(html)) ?? {};
  const rawOffers = product.offers;
  const offers = (Array.isArray(rawOffers) ? rawOffers[0] : rawOffers) ?? {};
  const brand = product.brand?.name;
  const publisher = product.publisher?.name;
  const authorNames = [];
  const collectAuthor = (value) => {
    if (typeof value === 'string') authorNames.push(value);
    else if (Array.isArray(value)) value.forEach(collectAuthor);
    else if (value && typeof value === 'object' && typeof value.name === 'string') authorNames.push(value.name);
  };
  collectAuthor(product.author);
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

  const imageCandidates = [];
  const ogImage = meta(html, 'og:image');
  if (ogImage) imageCandidates.push(ogImage);
  const ldImage = product.image;
  if (typeof ldImage === 'string') imageCandidates.push(ldImage);
  if (Array.isArray(ldImage)) {
    for (const entry of ldImage) {
      if (typeof entry === 'string') imageCandidates.push(entry);
      else if (entry && typeof entry === 'object' && typeof entry.url === 'string') imageCandidates.push(entry.url);
    }
  }
  const imgPattern = /<img[^>]+(?:src|data-src|data-image)=["']([^"']+)["']/gi;
  let imgMatch;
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
        .filter((src) => Boolean(src))
        .filter(
          (src) =>
            !/(fachada|logo|banner|sprite|icon|placeholder|pixel_gris|flyout|spinner|loading|transparent|blank|no[-_]?image|no[-_]?cover|no[-_]?picture|1x1|piv|fallback|widget|cta|yourprime|baby-products|1500x150|warning[_ -]?bar|veleta|eltercerpiso|evento-|marcadas|nophoto|goodreads_wide|assets\/facebook)/i.test(
              src,
            ),
        )
        .filter((src) => /\.(jpe?g|jfif|png|webp|gif)(\?|$)/i.test(src)),
    ),
  );
  let hostname = '';
  try {
    hostname = new URL(pageUrl).hostname.toLowerCase();
  } catch {
    // Keep the generic path when the page URL is malformed.
  }
  const isLibreriaProteo = /(^|\.)libreriaproteo\.com$/.test(hostname);
  const isExpectedLibreriaCover = (src) => {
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
  const image = isLibreriaProteo
    ? images.find(isExpectedLibreriaCover)
    : images.find((src) => /rainpos|product|cover|item|large|full/i.test(src)) ?? images[0];

  return {
    title: decodeEntities(title),
    description: stripTags(description),
    image,
    images,
    price: (typeof offers.price === 'number' || typeof offers.price === 'string' ? String(offers.price) : '') || meta(html, 'product:price:amount') || meta(html, 'og:price:amount') || '',
    publisher: typeof publisher === 'string' ? publisher : '',
    brand: typeof brand === 'string' ? brand : '',
    creators: authorNames.join(', '),
  };
}

function sourceRank(name) {
  if (name === 'todostuslibros.com') return 4;
  if (name === 'goodreads.com' || name === 'amazon.com') return 3;
  if (RPG_SHOPS.some((shop) => name.endsWith(shop))) return 3;
  if (name === 'openlibrary.org' || name === 'books.google.com') return 1;
  return 2;
}

const WATERMARK_HINT = /(marcadas|watermark|watermarked|wm_)/i;
const PLACEHOLDER_HINT =
  /(?:static\.cegal\.es\/imagenes\/marcadas\/|todostuslibros\.com\/img\/|marcadas|nophoto|no[-_ ]?cover|no[-_ ]?image|no[-_ ]?photo|pixel_gris|blank_box|goodreads_wide|gr-assets\.com\/assets\/(?:facebook|nophoto)\/|assets\/facebook|defecto\d|sin[-_ ]?imagen|imagen[-_ ]?no[-_ ]?disponible|portada[-_ ]?no[-_ ]?disponible|es[-_]default|image_loading|placeholder|spacer|1x1|ie8-panel|warning[_ -]?bar|veleta|evento-|fachada|flyout|spinner|yourprime|baby-products|1500x150|eltercerpiso|\/img\/l\/|\/img\/ets_|\/themes\/|\/modules\/(?:payment|blockreassurance|nsr_|nosolorol_app|ps_|ambjolisearch|prestashop|themeconfigurator|productcomments|ps_searchbar))/i;
const BAD_COVER_HOST =
  /(?:^|\.)(?:pictures\.abebooks\.com|assets\.prod\.abebookscdn\.com|cdn\.agapea\.com)$/i;
const isPlaceholderCover = (url) => {
  if (!url) return false;
  if (PLACEHOLDER_HINT.test(url)) return true;
  try {
    return BAD_COVER_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
};
const isWatermarkedCover = (url) =>
  Boolean(url && (WATERMARK_HINT.test(url) || isPlaceholderCover(url)));
const coverSourcePrior = (name, url) => {
  const shopBonus = COVER_FIRST_SHOPS.some((shop) => name.endsWith(shop)) ? 4 : 0;
  return (sourceRank(name) - 1) * 3 + shopBonus - (isWatermarkedCover(url) ? 12 : 0);
};

function isbn10From13(isbn13) {
  if (!isbn13.startsWith('978')) return undefined;
  const core = isbn13.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i += 1) sum += Number(core[i]) * (10 - i);
  const check = (11 - (sum % 11)) % 11;
  return `${core}${check === 10 ? 'X' : check}`;
}

const AMAZON_IMAGE_PATH = /\/images\/I\/([A-Za-z0-9+_-]+)(?:\.[A-Za-z0-9_,+-]+)?\.(jpe?g|png|webp|gif)/i;

function amazonCoverUrl(html) {
  const rawUrls = [
    html.match(/"landingImageUrl"\s*:\s*"([^"]+)"/)?.[1],
    html.match(/"hiRes"\s*:\s*"([^"]+)"/)?.[1],
    html.match(/"mainUrl"\s*:\s*"([^"]+)"/)?.[1],
  ].filter(Boolean);
  for (const raw of rawUrls) {
    const decoded = raw.replace(/&amp;/g, '&');
    let hostname = '';
    try {
      hostname = new URL(decoded).hostname;
    } catch {
      continue;
    }
    if (!/(^|\.)(?:media-amazon\.com|ssl-images-amazon\.com|amazon\.com)$/i.test(hostname)) continue;
    const match = decoded.match(AMAZON_IMAGE_PATH);
    if (!match) continue;
    const extension = match[2].toLowerCase().replace('jpeg', 'jpg');
    return `https://m.media-amazon.com/images/I/${match[1]}._AC_SL1500_.${extension}`;
  }
  return undefined;
}

async function lookupAmazonCover(isbn13) {
  const isbn10 = isbn10From13(isbn13);
  if (!isbn10) return undefined;
  const html = await fetchText(`https://www.amazon.com/dp/${encodeURIComponent(isbn10)}`, 8000);
  if (!html) return undefined;
  const url = amazonCoverUrl(html);
  return url && !isWatermarkedCover(url) ? url : undefined;
}

function bookScore(book) {
  let score = sourceRank(book.sourceName) * 10;
  if (book.coverUrl && !isWatermarkedCover(book.coverUrl)) score += 30;
  if (book.creators) score += 15;
  if (book.publisher) score += 5;
  if (book.publishDate) score += 5;
  if (book.language) score += 5;
  if (book.description && book.description.trim().length >= 40) score += 10;
  return score;
}

function cleanTitle(value) {
  return value
    .replace(/\s*[,|-]\s*ISBN[:\s]+.*$/i, '')
    .replace(/\s*[-–—]\s*97[89][\d-]{10,}.*$/i, '')
    .replace(/\s*\((?:ISBN[^)]*)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function lookupOpenLibrary(isbn13) {
  const url = `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(isbn13)}&format=json&jscmd=data`;
  let response;
  try {
    response = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  const payload = await response.json();
  const book = payload?.[`ISBN:${isbn13}`];
  if (!book) return null;
  const authors = (book.authors ?? []).map((author) => author?.name).filter(Boolean);
  const publishers = (book.publishers ?? []).map((publisher) => publisher?.name).filter(Boolean);
  const cover = book.cover;
  return {
    title: book.title ?? 'Untitled',
    creators: authors.join(', '),
    publisher: publishers[0],
    publishDate: book.publish_date,
    coverUrl: cover?.medium ?? cover?.small ?? cover?.large,
    description: book.notes,
    sourceUrl: `https://openlibrary.org/isbn/${isbn13}`,
    sourceName: 'openlibrary.org',
    isbn13,
  };
}

const GOODREADS_PLACEHOLDER_IMAGE =
  /(?:gr-assets\.com\/assets\/(?:facebook|nophoto)\/|goodreads_wide)/i;

async function lookupGoodreads(isbn13) {
  const url = `https://www.goodreads.com/book/isbn/${encodeURIComponent(isbn13)}`;
  let response;
  try {
    response = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  const html = await response.text();
  const product = pickProduct(jsonLdItems(html)) ?? {};
  const title =
    (typeof product.name === 'string' ? product.name : undefined) ??
    meta(html, 'og:title');
  if (!title) return null;
  const rawCover =
    meta(html, 'og:image') ??
    (typeof product.image === 'string' ? product.image : undefined);
  const coverUrl =
    rawCover && !GOODREADS_PLACEHOLDER_IMAGE.test(rawCover) &&
    !isPlaceholderCover(rawCover)
      ? rawCover
      : undefined;
  const authors = [];
  const collect = (value) => {
    if (typeof value === 'string') authors.push(value);
    else if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object' && typeof value.name === 'string') {
      authors.push(value.name);
    }
  };
  collect(product.author);
  return {
    title,
    creators: Array.from(new Set(authors)).join(', '),
    publisher: product.publisher?.name,
    publishDate: product.datePublished,
    description: meta(html, 'og:description'),
    coverUrl,
    sourceUrl: response.url || url,
    sourceName: 'goodreads.com',
    isbn13,
  };
}

async function lookupSpanishIsbn(isbn13) {
  if (!isbn13.startsWith('97884')) return null;
  const searchHtml = await fetchText(`https://www.todostuslibros.com/busquedas?keyword=${encodeURIComponent(isbn13)}`, 8000);
  if (!searchHtml) return { error: 'search page unavailable' };
  const links = Array.from(
    searchHtml.matchAll(/href="(https:\/\/www\.todostuslibros\.com\/libros\/[^"]+)"/g),
    (match) => decodeEntities(match[1]),
  );
  const compact = isbn13.replace(/\D/g, '');
  const url = links.find((link) => link.replace(/\D/g, '').includes(compact)) ?? links[0];
  if (!url) return { error: `no book link (${links.length} links found)` };
  const html = await fetchText(url, 8000);
  if (!html) return { error: `book page unavailable: ${url}` };
  const page = extractPage(html, url, '', '', isbn13);
  if (!page.title) return { error: `no title on ${url}` };
  return {
    title: page.title,
    creators: page.creators,
    publisher: page.publisher || page.brand,
    publishDate: '',
    description: page.description,
    price: page.price,
    coverUrl: isPlaceholderCover(page.image) ? undefined : page.image,
    sourceUrl: url,
    sourceName: 'todostuslibros.com',
    isbn13,
    page,
  };
}

async function searchIsbn(isbn13) {
  const html = await fetchText(`https://html.duckduckgo.com/html/?q=%22${encodeURIComponent(isbn13)}%22`, 8000);
  if (!html) return [];
  const titles = [];
  const snippets = [];
  const links = [];
  const titlePattern = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = titlePattern.exec(html))) {
    links.push(decodeEntities(match[1]));
    titles.push(stripTags(match[2]));
  }
  const snippetPattern = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
  while ((match = snippetPattern.exec(html))) snippets.push(stripTags(match[1]));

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
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);
}

async function searchWebCandidates(isbn13) {
  const results = await searchIsbn(isbn13);
  if (!results.length) return [];
  // Shops are ranked first, but a bookstore or Amazon page can carry the flat
  // cover when the leading shop only has a perspective mockup.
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
    .filter(Boolean)
    .map(({ result, page }) => ({
      title: page.title || result.title,
      creators: page.creators,
      publisher: page.publisher || page.brand,
      publishDate: '',
      description: page.description || result.snippet,
      price: page.price,
      coverUrl: isPlaceholderCover(page.image) ? undefined : page.image,
      sourceUrl: result.url,
      sourceName: result.host,
      isbn13,
      page,
      searchScore: result.score,
    }));
}

// Mirrors mergeCandidates() including the cover and coverCandidates fields.
function mergeCandidates(candidates, isbn13) {
  const ranked = [...candidates].sort((a, b) => bookScore(b) - bookScore(a));
  const primary =
    ranked.find(
      (candidate) =>
        candidate.title && candidate.coverUrl && !isWatermarkedCover(candidate.coverUrl),
    ) ?? ranked[0];
  const cover =
    ranked.find((c) => c.coverUrl && !isWatermarkedCover(c.coverUrl) && sourceRank(c.sourceName) >= 2)?.coverUrl ??
    ranked.find((c) => c.coverUrl && !isWatermarkedCover(c.coverUrl))?.coverUrl;
  const coverCandidates = [];
  const seen = new Set();
  for (const candidate of ranked) {
    if (!candidate.coverUrl || isWatermarkedCover(candidate.coverUrl) || seen.has(candidate.coverUrl)) continue;
    seen.add(candidate.coverUrl);
    coverCandidates.push({
      url: candidate.coverUrl,
      source: candidate.sourceName,
      position: 0,
      prior: coverSourcePrior(candidate.sourceName, candidate.coverUrl),
    });
  }
  const creators = ranked.find((candidate) => candidate.creators)?.creators ?? '';
  const publisher =
    ranked.find((candidate) => candidate.publisher)?.publisher ??
    ranked.find((candidate) => candidate.brand)?.brand ??
    '';

  return {
    title: cleanTitle(primary.title) || primary.title,
    creators,
    publisher,
    coverUrl: cover,
    coverCandidates,
    sourceName: primary.sourceName,
    ranked: ranked.map((candidate) => ({
      source: candidate.sourceName,
      title: candidate.title,
      coverUrl: candidate.coverUrl,
      allImages: candidate.page?.images,
      bookScore: bookScore(candidate),
    })),
    isbn13,
  };
}

const SHOP_AJAX = [
  {
    host: 'kartele33.es',
    url: (q) => `https://www.kartele33.es/buscar?controller=search&s=${encodeURIComponent(q)}&ajax=1`,
  },
  {
    host: 'quinto-elemento.es',
    url: (q) => `https://quinto-elemento.es/es/busqueda?s=${encodeURIComponent(q)}&ajax=1`,
  },
  {
    host: 'atlanticajuegos.com',
    url: (q) => `https://www.atlanticajuegos.com/es/busqueda?s=${encodeURIComponent(q)}&ajax=1`,
  },
  {
    host: 'nosolorol.com',
    url: (q) => `https://www.nosolorol.com/buscar?controller=search&s=${encodeURIComponent(q)}&ajax=1`,
  },
];

const COVER_FIRST_SHOPS = [
  'kartele33.es',
  'quinto-elemento.es',
  'atlanticajuegos.com',
  'nosolorol.com',
  'philibertnet.com',
  'jokercomics.es',
];

const TITLE_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'edition',
  'edicion',
  'roleplaying',
  'game',
  'rpg',
  'book',
  'libro',
  'del',
  'las',
  'los',
  'una',
  'por',
  'que',
  'con',
]);

function titleWords(value) {
  return new Set(
    (value ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((word) => word.length >= 3 && !TITLE_STOPWORDS.has(word)),
  );
}

function shopTitleMatch(expected, actual) {
  if (!expected || !actual) return false;
  const left = titleWords(expected);
  const right = titleWords(actual);
  let shared = 0;
  let longest = 0;
  for (const word of left) {
    if (!right.has(word)) continue;
    shared += 1;
    longest = Math.max(longest, word.length);
  }
  return shared >= 2 || (shared === 1 && longest >= 5);
}

function productImage(product) {
  return (
    product?.cover?.large?.url ??
    product?.cover?.bySize?.product_main_2x?.url ??
    product?.cover?.bySize?.product_main?.url ??
    product?.cover?.bySize?.large_default?.url ??
    product?.cover?.bySize?.default_xl?.url ??
    product?.cover?.bySize?.medium_default?.url ??
    product?.cover?.bySize?.home_default?.url
  );
}

async function lookupShopCovers(isbn13, title) {
  const found = [];
  await Promise.all(
    SHOP_AJAX.map(async (shop) => {
      const payload = await fetchText(shop.url(isbn13), 8000);
      if (!payload) return;
      let parsed;
      try {
        parsed = JSON.parse(payload);
      } catch {
        return;
      }
      for (const product of parsed.products ?? []) {
        const image = productImage(product);
        if (!image || isPlaceholderCover(image)) continue;
        const reference = String(product.reference ?? '');
        const name = String(product.name ?? '');
        if (
          !reference.includes(isbn13) &&
          !(title && shopTitleMatch(title, name)) &&
          !(title && name.toLowerCase().includes(title.toLowerCase()))
        ) {
          continue;
        }
        found.push({
          title: name,
          creators: '',
          publisher: '',
          publishDate: '',
          description: '',
          price: '',
          coverUrl: image,
          coverCandidates: [
            { url: image, source: shop.host, position: 0, prior: coverSourcePrior(shop.host, image) },
          ],
          sourceUrl: product.canonical_url ?? product.url ?? shop.url(isbn13),
          sourceName: shop.host,
          isbn13,
        });
      }
    }),
  );

  // Philibert has no JSON endpoint; its search page exposes the first product
  // image per card. Only take the main image, never the hover/interior ones.
  const philibert = await fetchText(
    `https://www.philibertnet.com/en/search?search_query=${encodeURIComponent(isbn13)}`,
    8000,
  );
  if (philibert) {
    const seen = new Set();
    for (const match of philibert.matchAll(
      /<img[^>]+class=["'][^"']*product-card__thumb[^"']*["'][^>]+src=["']([^"']+)["']/gi,
    )) {
      const image = match[1];
      if (!image.includes(isbn13) || seen.has(image)) continue;
      seen.add(image);
      found.push({
        title: '',
        creators: '',
        publisher: '',
        publishDate: '',
        description: '',
        price: '',
        coverUrl: image,
        coverCandidates: [
          {
            url: image,
            source: 'philibertnet.com',
            position: 0,
            prior: coverSourcePrior('philibertnet.com', image),
          },
        ],
        sourceUrl: 'https://www.philibertnet.com/en/search',
        sourceName: 'philibertnet.com',
        isbn13,
      });
      break;
    }
  }

  return found;
}

const JUNK_HINT = /(logo|icon|sprite|placeholder|pixel_gris|banner|favicon|blank_box)/i;
const THUMB_HINT = /(thumb|small|200x150|346x346|_ss|_sl)/i;
const LARGE_HINT = /(large|grande|full|1200|1000|800)/i;

function candidatePrior(candidate) {
  const url = candidate.url.toLowerCase();
  let prior = candidate.prior ?? 0;
  if (JUNK_HINT.test(url)) prior -= 40;
  if (THUMB_HINT.test(url)) prior -= 8;
  if (LARGE_HINT.test(url)) prior += 3;
  if (candidate.position === 0) prior += 8;
  else if (candidate.position === 1) prior += 2;
  else if (candidate.position === 2) prior -= 6;
  else if (candidate.position !== undefined) prior -= 28;
  return prior;
}

function rank(candidates) {
  return candidates
    .map((candidate, index) => ({ candidate, prior: candidatePrior(candidate), index }))
    .sort((a, b) => b.prior - a.prior || a.index - b.index)
    .map(({ candidate, prior }) => ({ ...candidate, prior }));
}

async function probe(isbn13) {
  console.log(`\n=== ${isbn13} ===`);
  const [spanish, openLibrary] = await Promise.all([
    lookupSpanishIsbn(isbn13),
    lookupOpenLibrary(isbn13),
  ]);
  const candidates = [];
  if (spanish && !spanish.error) candidates.push(spanish);
  if (openLibrary) candidates.push(openLibrary);

  console.log('direct providers:');
  console.log(`  todostuslibros: ${spanish ? (spanish.error ?? spanish.title) : 'skipped (not 97884)'}`);
  if (spanish?.page?.images) console.log(`    images: ${spanish.page.images.slice(0, 8).join('\n            ')}`);
  console.log(`  openlibrary:    ${openLibrary ? `${openLibrary.title} | cover=${openLibrary.coverUrl ?? 'none'}` : 'no record'}`);

  const isGood = (book) =>
    Boolean(
      book &&
        book.title &&
        book.coverUrl &&
        !isWatermarkedCover(book.coverUrl) &&
        sourceRank(book.sourceName) >= 2 &&
        (book.creators || book.publisher),
    );

  let mergedDirect = candidates.length ? mergeCandidates(candidates, isbn13) : null;
  console.log(
    `direct result ${isGood(mergedDirect) ? 'IS good enough; Goodreads and web search skipped' : 'is NOT good enough; trying Goodreads'}`,
  );

  if (!isGood(mergedDirect)) {
    const goodreads = await lookupGoodreads(isbn13);
    console.log(
      `  goodreads:      ${goodreads ? `${goodreads.title} | cover=${goodreads.coverUrl ?? 'none'}` : 'no record'}`,
    );
    if (goodreads) candidates.push(goodreads);
    if (candidates.length) mergedDirect = mergeCandidates(candidates, isbn13);
  }

  const shopCovers = await lookupShopCovers(isbn13, mergedDirect?.title);
  if (shopCovers.length) {
    console.log('direct shop covers:');
    for (const shop of shopCovers) {
      console.log(`  ${shop.sourceName} -> ${shop.coverUrl}`);
    }
    candidates.push(...shopCovers);
    mergedDirect = mergeCandidates(candidates, isbn13);
  }

  if (!isGood(mergedDirect)) {
    console.log('still not good enough; running DuckDuckGo');
    const web = await searchWebCandidates(isbn13);
    candidates.push(...web);
    if (!web.length) {
      console.log('  duckduckgo: no usable pages');
    } else {
      console.log('  duckduckgo picks:');
      for (const entry of web) {
        console.log(`    ${entry.sourceName} (search score ${entry.searchScore}) -> ${entry.coverUrl ?? 'NO COVER'}`);
        console.log(`      title: ${entry.title}`);
        if (entry.page?.images) {
          for (const image of entry.page.images.slice(0, 6)) console.log(`      img: ${image}`);
        }
      }
    }
  }

  if (!candidates.length) {
    console.log('RESULT: no candidate at all');
    return;
  }
  const merged = mergeCandidates(candidates, isbn13);
  if (merged.coverCandidates.length < 2) {
    const amazon = await lookupAmazonCover(isbn13);
    if (amazon) {
      merged.coverCandidates.push({
        url: amazon,
        source: 'amazon.com',
        position: 0,
        prior: coverSourcePrior('amazon.com', amazon),
      });
      if (!merged.coverUrl) merged.coverUrl = amazon;
      console.log(`  amazon flat:    ${amazon}`);
    }
  }
  console.log(`CHOSEN cover: ${merged.coverUrl ?? 'NONE'}  (primary source: ${merged.sourceName})`);
  console.log('candidates in picker order:');
  for (const candidate of rank(merged.coverCandidates)) {
    console.log(`  prior ${String(candidate.prior).padStart(4)}  ${candidate.source.padEnd(24)} ${candidate.url}`);
  }
}

const isbns = process.argv.slice(2);
if (!isbns.length) {
  console.error('usage: node tools/cover_lookup_probe.mjs <isbn13> [isbn13 ...]');
  process.exit(1);
}
for (const isbn13 of isbns) {
  await probe(isbn13);
}
