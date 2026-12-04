import { onlyDigits, type NormalizedBarcode } from '../isbn';
import { languageLabel } from '../tags';
import type { AdapterItem, AdapterSettings, LookupAdapter } from './types';
import {
  decodeEntities,
  extractPage,
  fetchJson,
  fetchText,
  jsonLdItems,
  searchWeb,
  stripTags,
} from './web';

const GAMEUPC_TEST_KEY = 'test_test_test_test_test';

const GAME_SHOPS = [
  'boardgamegeek.com',
  'miniaturemarket.com',
  'gamenerdz.com',
  'coolstuffinc.com',
  'meeplemart.com',
  '401games.ca',
  'frontlinehobbies.com.au',
  'boardgameoracle.com',
  // Spanish and European shops are important for 84-prefix EANs.
  'dungeonmarvels.com',
  'juegosdelamesaredonda.com',
  'turolgames.com',
  'masterofgames.es',
  'dadosfuera.com',
  'zacatrus.es',
  'elduendejuegos.com',
  'goblingames.es',
  'mishigeek.com',
  'fnac.es',
  'deviramericas.com',
  'tablerum.com',
  'agapea.com',
  'libreriaserendipia.com',
  'ludonauta.es',
  'holocubierta.com',
  'empiregames.es',
  // Amazon is useful for covers but mixes in books, music and video, so it
  // stays last and its pages are filtered below.
  'amazon.com',
];

interface GameUpcVersion {
  name?: string;
  published?: string;
  language?: string;
}

interface GameUpcInfo {
  id?: number;
  name?: string;
  published?: string;
  thumbnail_url?: string;
  image_url?: string;
  page_url?: string;
  confidence?: number;
  version_status?: string;
  versions?: GameUpcVersion[];
}

interface GameUpcResponse {
  upc?: string;
  name?: string;
  searched_for?: string;
  bgg_info_status?: string;
  bgg_info?: GameUpcInfo[];
}

interface GoUpcInfo {
  title: string;
  brand: string;
  category: string;
  description: string;
  image?: string;
}

const goUpcCache = new Map<string, GoUpcInfo>();

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanTabletopTitle(value: string, brand: string): string {
  let title = value.replace(/\s+/g, ' ').trim();

  if (brand) {
    title = title.replace(new RegExp(`^${escapeRegExp(brand)}\\s+`, 'i'), '');
  }

  title = title
    .replace(
      /\s*[-|–—]\s*(juego de mesa|juego de cartas|juegos de mesa|board game|card game|family game)\s*$/i,
      '',
    )
    .replace(
      /\s*\((juego de mesa|juego de cartas|juegos de mesa|board game|card game)\)\s*$/i,
      '',
    )
    .trim();

  return title || value;
}

/**
 * A title search for a game can also match a novel, a soundtrack or a video.
 * Reject those pages rather than writing their description into a game record.
 */
function looksLikeDifferentMedia(value: string): boolean {
  return /(kindle|paperback|hardcover|audiobook|e-?book|thriller|free download|borrow|blu-?ray|\bdvd\b|prime video|discogs|wowhead|imdb|goodreads)/i.test(
    value,
  );
}

const TITLE_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'this',
  'that',
  'new',
  'edition',
  'version',
  'board',
  'game',
  'games',
  'card',
  'cards',
  'juego',
  'juegos',
  'mesa',
  'cartas',
  'de',
  'del',
  'la',
  'el',
  'los',
  'las',
  'y',
]);

function titleWords(value: string): string[] {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((word) => word.length > 2 && !TITLE_STOP_WORDS.has(word));
}

/** True when two titles share a meaningful word, e.g. Gloomhaven. */
function titlesOverlap(a: string, b: string): boolean {
  const words = new Set(titleWords(a));
  return titleWords(b).some((word) => words.has(word));
}

function isGameGoUpc(info: GoUpcInfo): boolean {
  if (info.category) {
    return /(games?|toys?|juegos?|juguetes?|hobby|collectibles?)/i.test(info.category);
  }

  if (/(games?|juegos?|toys?|hobby)/i.test(info.brand)) return true;

  return /(juego de mesa|juegos de mesa|juego de cartas|board game|card game|expansion)/i.test(
    `${info.title} ${info.description}`,
  );
}

const LANGUAGE_LABELS: Record<string, string> = {
  castellano: 'spanish',
  español: 'spanish',
  espanol: 'spanish',
  spanish: 'spanish',
  inglés: 'english',
  ingles: 'english',
  english: 'english',
  francés: 'french',
  frances: 'french',
  french: 'french',
  alemán: 'german',
  aleman: 'german',
  german: 'german',
  italiano: 'italian',
  italian: 'italian',
  portugués: 'portuguese',
  portugues: 'portuguese',
  portuguese: 'portuguese',
  catalán: 'catalan',
  catalan: 'catalan',
  català: 'catalan',
  neerlandés: 'dutch',
  dutch: 'dutch',
  polaco: 'polish',
  polish: 'polish',
  ruso: 'russian',
  russian: 'russian',
  japonés: 'japanese',
  japanese: 'japanese',
};

function languageFromValue(value: string): string | undefined {
  const text = stripTags(value).toLowerCase();
  for (const [alias, label] of Object.entries(LANGUAGE_LABELS)) {
    if (
      new RegExp(
        `(^|[^a-záéíóúñü])${escapeRegExp(alias)}([^a-záéíóúñü]|$)`,
        'i',
      ).test(text)
    ) {
      return label;
    }
  }
  return undefined;
}

/**
 * Only trust an explicit product language: JSON-LD inLanguage, a field such as
 * "Idioma: Castellano", or "(castellano)" in the product title. Site UI language
 * is deliberately ignored, and an absent value stays absent.
 */
function languageFromPage(
  html: string,
  page: { title: string; language: string },
  result: { title: string },
): string | undefined {
  if (page.language) return page.language;

  const explicit = html.match(
    /(?:Idioma|Language)\s*:?\s*(?:<[^>]+>\s*)*([^<\n]{2,40})/i,
  );
  if (explicit) {
    const language = languageFromValue(explicit[1]);
    if (language) return language;
  }

  return languageFromValue(`${result.title} ${page.title}`);
}

function propertyValue(
  product: Record<string, unknown>,
  namePattern: RegExp,
): string | undefined {
  const properties = Array.isArray(product.additionalProperty)
    ? product.additionalProperty
    : [];

  for (const entry of properties) {
    const record = asRecord(entry);
    if (!record) continue;
    const name = typeof record.name === 'string' ? record.name : '';
    const value = typeof record.value === 'string' ? record.value.trim() : '';
    if (value && namePattern.test(name)) return value;
  }

  return undefined;
}

/**
 * Devir's store exposes SKUs and product JSON-LD. Matching the SKU to the
 * scanned barcode makes this a deterministic publisher source (Carcassonne,
 * Quest, ...) for publisher, description, cover, players, play time, age and
 * edition language.
 */
async function lookupDevirProduct(
  title: string,
  code: NormalizedBarcode,
): Promise<Partial<AdapterItem> | null> {
  if (!title) return null;

  const payload = await fetchJson(
    `https://deviramericas.com/wp-json/wc/store/products?search=${encodeURIComponent(
      title,
    )}&per_page=100`,
    9000,
  );
  const products = Array.isArray(payload) ? payload : [];
  const barcode = code.digits.padStart(13, '0');

  const match = products
    .map((product) => asRecord(product))
    .find((product) => {
      if (!product) return false;
      const sku = typeof product.sku === 'string' ? onlyDigits(product.sku) : '';
      return sku.padStart(13, '0') === barcode;
    });

  if (!match) return null;

  const permalink = typeof match.permalink === 'string' ? match.permalink : '';
  const name = typeof match.name === 'string' ? stripTags(match.name) : title;
  let description =
    typeof match.description === 'string'
      ? stripTags(match.description)
      : typeof match.short_description === 'string'
        ? stripTags(match.short_description)
        : '';
  let publisher = 'Devir';
  let coverUrl: string | undefined;
  let language: string | undefined;
  let players: string | undefined;
  let playTime: string | undefined;
  let ageGroup: string | undefined;

  if (permalink) {
    const html = await fetchText(permalink, 10000);
    if (html) {
      const items = jsonLdItems(html);
      const product = items.find((item) => {
        const rawType = item['@type'];
        const type = (Array.isArray(rawType) ? rawType.join(' ') : String(rawType)).toLowerCase();
        return type.includes('product');
      });

      if (product) {
        const rawImage = product.image;
        if (typeof rawImage === 'string') coverUrl = rawImage;
        else if (Array.isArray(rawImage)) {
          coverUrl = rawImage.find((value): value is string => typeof value === 'string');
        }

        const rawBrand = product.brand;
        const brandName =
          typeof rawBrand === 'string'
            ? rawBrand
            : rawBrand && typeof rawBrand === 'object'
              ? (rawBrand as Record<string, unknown>).name
              : undefined;
        if (typeof brandName === 'string' && brandName) publisher = brandName;

        if (!description && typeof product.description === 'string') {
          description = stripTags(product.description);
        }

        players = propertyValue(product, /jugadores|players/i);
        const age = propertyValue(product, /edad|age/i);
        if (age) ageGroup = /^\d+$/.test(age) ? `${age}+` : age;
        const duration = propertyValue(product, /duraci[oó]n|minutos|play.?time/i);
        if (duration) {
          playTime = /^\d+$/.test(duration) ? `${duration} min` : duration;
        }
      }

      const rawLanguage = items
        .map((item) => item.inLanguage)
        .find((value): value is string => typeof value === 'string');
      if (rawLanguage) language = languageLabel(rawLanguage) || undefined;
    }
  }

  return {
    title: name,
    publisher,
    description,
    coverUrl,
    language,
    players,
    playTime,
    ageGroup,
    sourceUrl: permalink,
    sourceName: 'deviramericas.com',
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : null;
}

async function lookupGameUpc(
  upc: string,
  apiKey: string,
): Promise<{ payload: GameUpcResponse; info?: GameUpcInfo } | null> {
  const payload = asRecord(
    await fetchJson(`https://api.gameupc.com/test/upc/${encodeURIComponent(upc)}`, 9000, {
      'x-api-key': apiKey,
    }),
  ) as GameUpcResponse | null;
  if (!payload) return null;

  const infos = Array.isArray(payload.bgg_info) ? payload.bgg_info : [];
  return { payload, info: infos[0] };
}

/**
 * Go-UPC is a free, no-key barcode database with crowdsourced game entries.
 * It is especially useful for Spanish EANs that GameUPC does not know or only
 * suggests at low confidence.
 */
async function lookupGoUpc(upc: string): Promise<GoUpcInfo | null> {
  const cached = goUpcCache.get(upc);
  if (cached) return cached;

  const url = `https://go-upc.com/search?q=${encodeURIComponent(upc)}`;
  let html = await fetchText(url, 10000);
  if (!html) {
    // Go-UPC rate-limits bursts with 429. One short retry covers the common
    // case without adding latency to successful lookups.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    html = await fetchText(url, 10000);
  }
  if (!html) return null;

  const title = html.match(/<h1[^>]*class="product-name"[^>]*>([\s\S]*?)<\/h1>/i);
  if (!title) return null;

  const imageBlock = html.match(
    /<figure[^>]*class="product-image[^"]*"[^>]*>([\s\S]*?)<\/figure>/i,
  );
  const image = imageBlock?.[1].match(/<img[^>]+src="([^"]+)"/i)?.[1];
  const brand = html.match(
    /<td[^>]*class="metadata-label"[^>]*>\s*Brand\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/i,
  )?.[1];
  const category = html.match(
    /<td[^>]*class="metadata-label"[^>]*>\s*Category\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/i,
  )?.[1];
  const description = html.match(
    /<h2>\s*Description\s*<\/h2>\s*<span>([\s\S]*?)<\/span>/i,
  )?.[1];

  const info: GoUpcInfo = {
    title: stripTags(title[1]),
    brand: brand ? stripTags(brand) : '',
    category: category ? stripTags(category) : '',
    description: description ? stripTags(description) : '',
    image: image ? decodeEntities(image) : undefined,
  };

  if (!isGameGoUpc(info)) return null;
  if (looksLikeDifferentMedia(`${info.title} ${info.description}`)) return null;
  goUpcCache.set(upc, info);
  return info;
}

function parseAttrs(value: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([\w:-]+)="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value))) {
    attrs[match[1]] = decodeEntities(match[2]);
  }
  return attrs;
}

function tagsNamed(xml: string, name: string): Record<string, string>[] {
  const tags: Record<string, string>[] = [];
  const pattern = new RegExp(`<${name}\\b([^>]*)\\/?>`, 'gi');
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml))) tags.push(parseAttrs(match[1]));
  return tags;
}

function tagText(xml: string, name: string): string | undefined {
  const match = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i'));
  if (!match) return undefined;
  return stripTags(match[1]);
}

function playerRange(min?: string, max?: string): string {
  const low = Number(min);
  const high = Number(max);
  if (!low && !high) return '';
  if (low && high && low !== high) return high >= 99 ? `${low}+` : `${low}-${high}`;
  return String(low || high);
}

function playTimeRange(
  min?: string,
  max?: string,
  playingTime?: string,
): string {
  const low = Number(min) || Number(playingTime);
  const high = Number(max) || Number(playingTime);
  if (low && high && low !== high) return `${low}-${high} min`;
  const value = low || high;
  return value ? `${value} min` : '';
}

async function lookupBgg(
  bggId: number,
  token: string,
): Promise<Partial<AdapterItem> | null> {
  const bearer = token.trim().replace(/^Bearer\s+/i, '');
  if (!bearer) return null;

  const xml = await fetchText(
    `https://boardgamegeek.com/xmlapi2/thing?id=${bggId}&type=boardgame`,
    12000,
    {
      Authorization: `Bearer ${bearer}`,
      Accept: 'application/xml,text/xml,*/*',
    },
  );
  if (!xml || !/<item\b/i.test(xml)) return null;

  const names = tagsNamed(xml, 'name');
  const primary = names.find((name) => name.type === 'primary') ?? names[0];
  const links = tagsNamed(xml, 'link');
  const designers = links
    .filter((link) => link.type === 'boardgamedesigner' && link.value)
    .map((link) => link.value);
  const publishers = links
    .filter((link) => link.type === 'boardgamepublisher' && link.value)
    .map((link) => link.value);

  const minPlayers = tagsNamed(xml, 'minplayers')[0]?.value;
  const maxPlayers = tagsNamed(xml, 'maxplayers')[0]?.value;
  const minPlayTime = tagsNamed(xml, 'minplaytime')[0]?.value;
  const maxPlayTime = tagsNamed(xml, 'maxplaytime')[0]?.value;
  const playingTime = tagsNamed(xml, 'playingtime')[0]?.value;
  const minAge = tagsNamed(xml, 'minage')[0]?.value;
  const year = tagsNamed(xml, 'yearpublished')[0]?.value;
  const description = tagText(xml, 'description');
  const image = tagText(xml, 'image');
  const thumbnail = tagText(xml, 'thumbnail');

  return {
    title: primary?.value || undefined,
    creators: designers.join(', '),
    publisher: publishers[0] ?? '',
    publishDate: year ?? '',
    description: description ?? '',
    coverUrl: image || thumbnail,
    players: playerRange(minPlayers, maxPlayers),
    playTime: playTimeRange(minPlayTime, maxPlayTime, playingTime),
    ageGroup: minAge ? `${minAge}+` : '',
  };
}

function itemFromGameUpc(
  info: GameUpcInfo,
  payload: GameUpcResponse,
  code: NormalizedBarcode,
): AdapterItem {
  const version = info.versions?.[0];
  const status = payload.bgg_info_status;
  const note =
    status && status !== 'verified'
      ? `GameUPC matched "${payload.searched_for || info.name}" with ${
          info.confidence ?? 0
        }% confidence; check the title and version.`
      : undefined;

  return {
    barcode: code.digits,
    upc: code.kind === 'upc' ? code.digits : undefined,
    title: info.name ?? '',
    creators: '',
    publisher: '',
    publishDate: info.published ? String(info.published) : '',
    description: '',
    price: '',
    coverUrl: info.image_url || info.thumbnail_url,
    sourceUrl:
      info.page_url ??
      (info.id ? `https://boardgamegeek.com/boardgame/${info.id}` : ''),
    sourceName: 'boardgamegeek.com',
    sourceNote: note,
    // Only trust the version language when GameUPC matched the exact version.
    // Otherwise the first version in the list can be an unrelated printing.
    language:
      info.version_status === 'verified'
        ? languageLabel(version?.language ?? '') || undefined
        : undefined,
  };
}

function itemFromGoUpc(info: GoUpcInfo, code: NormalizedBarcode): AdapterItem {
  return {
    barcode: code.digits,
    upc: code.kind === 'upc' ? code.digits : undefined,
    title: cleanTabletopTitle(info.title, info.brand),
    creators: '',
    publisher: info.brand,
    publishDate: '',
    description: info.description,
    price: '',
    coverUrl: info.image,
    sourceUrl: `https://go-upc.com/search?q=${encodeURIComponent(code.digits)}`,
    sourceName: 'go-upc.com',
  };
}

function mergeItem(base: AdapterItem, extra: Partial<AdapterItem>): AdapterItem {
  return {
    ...base,
    title: extra.title || base.title,
    creators: extra.creators || base.creators,
    publisher: extra.publisher || base.publisher,
    publishDate: extra.publishDate || base.publishDate,
    description: extra.description || base.description,
    coverUrl: extra.coverUrl || base.coverUrl,
    players: extra.players || base.players,
    playTime: extra.playTime || base.playTime,
    ageGroup: extra.ageGroup || base.ageGroup,
    language: base.language || extra.language,
    sourceUrl: extra.sourceUrl || base.sourceUrl,
    sourceName: extra.sourceName || base.sourceName,
  };
}

async function fromRetailer(code: NormalizedBarcode): Promise<AdapterItem | null> {
  const results = (await searchWeb(code.digits, GAME_SHOPS)).filter(
    (result) => result.score > 0,
  );

  for (const result of results.slice(0, 4)) {
    const html = await fetchText(result.url);
    if (!html) continue;

    const page = extractPage(html, result.url, result.title, result.snippet);
    if (!page.title && !page.image) continue;
    if (looksLikeDifferentMedia(`${page.title} ${page.description}`)) continue;

    return {
      barcode: code.digits,
      upc: code.kind === 'upc' ? code.digits : undefined,
      title: page.title || result.title,
      creators: page.creators,
      publisher: page.publisher || page.brand || '',
      publishDate: page.published ? page.published.slice(0, 10) : '',
      description: page.description || result.snippet,
      price: page.price,
      coverUrl: page.image,
      sourceUrl: result.url,
      sourceName: result.host,
      language: languageFromPage(html, page, result),
    };
  }

  return null;
}

async function fillFromRetailer(
  item: AdapterItem,
  code: NormalizedBarcode,
): Promise<AdapterItem> {
  if (item.description && item.publisher && item.coverUrl && item.language) return item;

  let next = { ...item };
  const queries = [code.digits, item.title].filter(
    (query, index, all): query is string => Boolean(query) && all.indexOf(query) === index,
  );

  for (const query of queries) {
    if (next.description && next.publisher && next.coverUrl && next.language) break;

    const results = (await searchWeb(query, GAME_SHOPS)).filter(
      (result) => result.score > 0,
    );

    for (const result of results.slice(0, 4)) {
      const html = await fetchText(result.url);
      if (!html) continue;

      const page = extractPage(html, result.url, result.title, result.snippet);
      if (looksLikeDifferentMedia(`${page.title} ${page.description}`)) continue;

      // A shop page found by title must at least be about the same game. A
      // page found by barcode is accepted when it carries that barcode.
      const pageMatches =
        html.includes(code.digits) || titlesOverlap(next.title, page.title);
      if (!pageMatches) continue;

      if (!next.creators && page.creators) next.creators = page.creators;
      if (!next.description && page.description) next.description = page.description;
      if (!next.publisher && (page.publisher || page.brand)) {
        next.publisher = page.publisher || page.brand;
      }
      if (!next.coverUrl && page.image) next.coverUrl = page.image;
      if (!next.price && page.price) next.price = page.price;
      if (!next.publishDate && page.published) next.publishDate = page.published.slice(0, 10);
      if (!next.language) {
        const language = languageFromPage(html, page, result);
        if (language) next.language = language;
      }

      if (next.description && next.publisher && next.language) break;
    }
  }

  return next;
}

const GAMEUPC_TRUSTED_CONFIDENCE = 80;

async function resolveGame(
  code: NormalizedBarcode,
  settings: AdapterSettings,
): Promise<AdapterItem | null> {
  let item: AdapterItem | null = null;
  let bggId: number | undefined;

  const [gameUpc, goUpc] = await Promise.all([
    lookupGameUpc(code.digits, settings.gameUpcKey || GAMEUPC_TEST_KEY),
    lookupGoUpc(code.digits),
  ]);

  const info = gameUpc?.info;
  const payload = gameUpc?.payload;
  const confidence = info?.confidence ?? 0;
  const trusted =
    Boolean(info?.name) &&
    (payload?.bgg_info_status === 'verified' || confidence >= GAMEUPC_TRUSTED_CONFIDENCE);

  if (info?.name && payload && trusted) {
    item = itemFromGameUpc(info, payload, code);
    const id = Number(info.id);
    bggId = Number.isFinite(id) && id > 0 ? id : undefined;
  }

  // A direct barcode record beats a low-confidence GameUPC suggestion. This is
  // what catches Spanish EANs such as Devir's "Quest", where GameUPC guessed
  // "Warhammer Quest" at 47%.
  if (!item && goUpc) item = itemFromGoUpc(goUpc, code);
  if (!item) item = await fromRetailer(code);

  if (!item && info?.name && payload) {
    // Never write an unconfirmed low-confidence suggestion: GameUPC guessed
    // "Warhammer Quest" for a Spanish Quest EAN at 47%. A miss is safer than a
    // wrong item; the user can retry or use manual entry.
    return null;
  }

  if (!item) return null;

  if (goUpc && titlesOverlap(item.title, goUpc.title)) {
    if (!item.coverUrl && goUpc.image) item.coverUrl = goUpc.image;
    if (!item.description && goUpc.description) item.description = goUpc.description;
    if (!item.publisher && goUpc.brand) item.publisher = goUpc.brand;
  }

  if (bggId && settings.bggToken) {
    const bgg = await lookupBgg(bggId, settings.bggToken);
    if (bgg) item = mergeItem(item, bgg);
  }

  if (!item.description || !item.publisher || !item.language) {
    const devir = await lookupDevirProduct(item.title, code);
    if (devir) item = mergeItem(item, devir);
  }

  if (!item.description || !item.publisher || !item.language) {
    item = await fillFromRetailer(item, code);
  }

  return item;
}

function defaults(item: AdapterItem): { tags: string[]; notes?: string } {
  const notes = [
    item.sourceUrl ? `Source: ${item.sourceUrl}` : '',
    item.sourceNote ?? '',
  ]
    .filter(Boolean)
    .join('\n');

  return { tags: ['board game'], notes: notes || undefined };
}

export const tabletopAdapter: LookupAdapter = {
  id: 'tabletop',
  label: 'Tabletop games',
  shortLabel: 'Tabletop',
  description:
    'Looks up a UPC on GameUPC and Go-UPC, checks Devir\'s publisher store by SKU, enriches with BoardGameGeek when an API token is set, and falls back to board game shops.',
  itemType: 'boardgame',
  accepts: (code) => code.kind === 'upc' || code.kind === 'ean13',
  resolve: (code, settings) => resolveGame(code, settings),
  defaults,
};
