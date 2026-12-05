import type { NormalizedBarcode } from '../isbn';
import { languageLabel } from '../tags';
import {
  candidatesFromUrls,
  coverCandidate,
  mergeCoverCandidates,
} from './covers';
import {
  devirProductUrlFromHtml,
  devirSearchUrl,
  isDevirPublisher,
  preferRetailerCover,
  retailerPageCoverUrls,
  retailerUrlPrior,
} from './retailerCovers';
import { strongTitleMatch, titlesOverlap } from './titles';
import type { AdapterItem, AdapterSettings, CoverCandidate, LookupAdapter } from './types';
import {
  decodeEntities,
  extractPage,
  fetchJson,
  fetchText,
  searchWeb,
  stripTags,
} from './web';

const GAMEUPC_TEST_KEY = 'test_test_test_test_test';

const GAME_SHOPS = [
  'boardgamegeek.com',
  // Publishers often expose a flat front cover even when shops only have a
  // 3D box render. Devir calls it "-frontflat".
  'deviramericas.com',
  'devir.es',
  'devir.com',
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
  version_id?: number;
  name?: string;
  published?: string | number;
  language?: string;
  image_url?: string;
  thumbnail_url?: string;
  confidence?: number;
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

interface BggVersion {
  id: number;
  name: string;
  year?: string;
  language?: string;
  publisher?: string;
  image?: string;
  thumbnail?: string;
  lengthIn?: number;
  widthIn?: number;
  depthIn?: number;
  weightLb?: number;
}

interface BggBoxHint {
  versionId?: number;
  language?: string;
  year?: string;
}

function positiveNumber(value: string | undefined): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function tagNumber(xml: string, name: string): number | undefined {
  const attr = tagsNamed(xml, name)[0]?.value;
  return positiveNumber(attr) ?? positiveNumber(tagText(xml, name));
}

/**
 * BGG returns every edition inside <versions> when versions=1 is requested.
 * The edition id is the same id GameUPC returns, which lets us use the exact
 * box that was scanned instead of an average shape.
 */
function parseBggVersions(xml: string): BggVersion[] {
  const block = xml.match(/<versions\b[^>]*>([\s\S]*?)<\/versions>/i)?.[1];
  if (!block) return [];

  const versions: BggVersion[] = [];
  const pattern = /<item\b([^>]*)>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(block))) {
    const attrs = parseAttrs(match[1]);
    const id = Number(attrs.id);
    if (attrs.type !== 'boardgameversion' || !Number.isFinite(id) || id <= 0) continue;

    const body = match[2];
    const names = tagsNamed(body, 'name');
    const links = tagsNamed(body, 'link');
    const name = names.find((entry) => entry.type === 'primary')?.value ?? names[0]?.value ?? '';
    const language = links.find((entry) => entry.type === 'language')?.value;
    const publisher = links.find((entry) => entry.type === 'boardgamepublisher')?.value;
    const year = tagsNamed(body, 'yearpublished')[0]?.value;
    const lengthIn = tagNumber(body, 'length');
    const widthIn = tagNumber(body, 'width');
    const depthIn = tagNumber(body, 'depth');
    const weightLb = tagNumber(body, 'weight');
    const image = tagText(body, 'image');
    const thumbnail = tagText(body, 'thumbnail');

    versions.push({
      id,
      name,
      year: year || undefined,
      language: language || undefined,
      publisher: publisher || undefined,
      image: image || undefined,
      thumbnail: thumbnail || undefined,
      lengthIn,
      widthIn,
      depthIn,
      weightLb,
    });
  }

  return versions;
}

/**
 * BGG serves each edition's own box art inside <versions>. The image is the
 * full master (the flat front cover for many printings); the thumbnail is the
 * signed 200x150 variant used when a master is missing.
 */
function bggVersionCoverCandidates(
  versions: BggVersion[],
  hint: BggBoxHint,
): CoverCandidate[] {
  const candidates: CoverCandidate[] = [];
  const seen = new Set<string>();
  const hintLanguage = languageLabel(hint.language ?? '');

  const scored = versions
    .map((version) => {
      const exact = hint.versionId !== undefined && version.id === hint.versionId;
      const sameLanguage =
        Boolean(hintLanguage) &&
        languageLabel(version.language ?? '') === hintLanguage;
      const sameYear =
        Boolean(hint.year) &&
        String(version.year ?? '') === String(hint.year).slice(0, 4);
      let prior = 8;
      if (exact) prior += 14;
      if (sameLanguage) prior += 8;
      if (sameYear) prior += 4;
      return { version, prior };
    })
    .sort((a, b) => b.prior - a.prior);

  for (const { version, prior } of scored) {
    const url = version.image || version.thumbnail;
    if (!url) continue;
    const pic = bggPictureId(url);
    if (pic) {
      if (seen.has(pic)) continue;
      seen.add(pic);
    }
    const candidate = coverCandidate(url, 'boardgamegeek.com', 1, prior);
    if (candidate) candidates.push(candidate);
  }

  return candidates.slice(0, 20);
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function boxFromVersion(version: BggVersion, source: 'bgg-version' | 'bgg-representative'): Partial<AdapterItem> | null {
  const { lengthIn, widthIn, depthIn } = version;
  if (!lengthIn || !widthIn || !depthIn) return null;

  const lengthMm = Math.round(lengthIn * 25.4);
  const widthMm = Math.round(widthIn * 25.4);
  const depthMm = Math.round(depthIn * 25.4);

  // Reject placeholder or nonsensical version measurements.
  if (
    lengthMm < 50 ||
    lengthMm > 1200 ||
    widthMm < 30 ||
    widthMm > 1200 ||
    depthMm < 4 ||
    depthMm > 500
  ) {
    return null;
  }

  return {
    boxLengthMm: lengthMm,
    boxWidthMm: widthMm,
    boxDepthMm: depthMm,
    boxWeightG:
      version.weightLb && version.weightLb > 0
        ? Math.round(version.weightLb * 453.59237)
        : undefined,
    boxVersionId: source === 'bgg-version' ? version.id : undefined,
    boxSizeSource: source,
  };
}

function representativeBox(versions: BggVersion[]): Partial<AdapterItem> | null {
  const measured = versions.filter(
    (version) => version.lengthIn && version.widthIn && version.depthIn,
  );
  if (!measured.length) return null;

  const representative: BggVersion = {
    id: 0,
    name: 'Representative edition',
    lengthIn: median(measured.map((version) => version.lengthIn as number)),
    widthIn: median(measured.map((version) => version.widthIn as number)),
    depthIn: median(measured.map((version) => version.depthIn as number)),
    weightLb: median(
      measured
        .map((version) => version.weightLb)
        .filter((value): value is number => Boolean(value)),
    ),
  };

  return boxFromVersion(representative, 'bgg-representative');
}

function selectBggBox(versions: BggVersion[], hint: BggBoxHint): Partial<AdapterItem> | null {
  const measured = versions.filter(
    (version) => version.lengthIn && version.widthIn && version.depthIn,
  );
  if (!measured.length) return null;

  if (hint.versionId) {
    const exact = measured.find((version) => version.id === hint.versionId);
    if (exact) return boxFromVersion(exact, 'bgg-version');
  }

  const language = languageLabel(hint.language);
  if (language) {
    const matches = measured.filter(
      (version) => languageLabel(version.language) === language,
    );
    if (matches.length) {
      const year = Number(hint.year);
      const withYear = Number.isFinite(year)
        ? matches.filter((version) => Number(version.year) === year)
        : [];
      return boxFromVersion(withYear[0] ?? matches[0], 'bgg-representative');
    }
  }

  const year = Number(hint.year);
  if (Number.isFinite(year)) {
    const matches = measured.filter((version) => Number(version.year) === year);
    if (matches.length) return boxFromVersion(matches[0], 'bgg-representative');
  }

  return representativeBox(measured);
}

async function lookupBgg(
  bggId: number,
  token: string,
  boxHint: BggBoxHint = {},
): Promise<Partial<AdapterItem> | null> {
  const bearer = token.trim().replace(/^Bearer\s+/i, '');
  if (!bearer) return null;

  const baseUrl = `https://boardgamegeek.com/xmlapi2/thing?id=${bggId}&type=boardgame`;
  const headers = {
    Authorization: `Bearer ${bearer}`,
    Accept: 'application/xml,text/xml,*/*',
  };

  // Versions are optional: if the extra payload fails, keep the basic item.
  let xml = await fetchText(`${baseUrl}&versions=1`, 20000, headers);
  if (!xml || !/<item\b/i.test(xml)) {
    xml = await fetchText(baseUrl, 12000, headers);
  }
  if (!xml || !/<item\b/i.test(xml)) return null;

  // The <versions> block repeats <name>, <link>, <image> and <thumbnail> for
  // each edition. Parse the main item from the part before it, so a version's
  // cover can never become the game's main cover by accident.
  const main = xml.split(/<versions\b/i)[0];
  const names = tagsNamed(main, 'name');
  const primary = names.find((name) => name.type === 'primary') ?? names[0];
  const links = tagsNamed(main, 'link');
  const designers = links
    .filter((link) => link.type === 'boardgamedesigner' && link.value)
    .map((link) => link.value);
  const publishers = links
    .filter((link) => link.type === 'boardgamepublisher' && link.value)
    .map((link) => link.value);

  const minPlayers = tagsNamed(main, 'minplayers')[0]?.value;
  const maxPlayers = tagsNamed(main, 'maxplayers')[0]?.value;
  const minPlayTime = tagsNamed(main, 'minplaytime')[0]?.value;
  const maxPlayTime = tagsNamed(main, 'maxplaytime')[0]?.value;
  const playingTime = tagsNamed(main, 'playingtime')[0]?.value;
  const minAge = tagsNamed(main, 'minage')[0]?.value;
  const year = tagsNamed(main, 'yearpublished')[0]?.value;
  const description = tagText(main, 'description');
  const image = tagText(main, 'image');
  const thumbnail = tagText(main, 'thumbnail');
  const versions = parseBggVersions(xml);
  const box = selectBggBox(versions, boxHint);

  return {
    title: primary?.value || undefined,
    creators: designers.join(', '),
    publisher: publishers[0] ?? '',
    publishDate: year ?? '',
    description: description ?? '',
    coverUrl: image || thumbnail,
    coverCandidates: mergeCoverCandidates(
      candidatesFromUrls([image, thumbnail], 'boardgamegeek.com', () => 2),
      bggVersionCoverCandidates(versions, boxHint),
    ),
    players: playerRange(minPlayers, maxPlayers),
    playTime: playTimeRange(minPlayTime, maxPlayTime, playingTime),
    ageGroup: minAge ? `${minAge}+` : '',
    ...(box ?? {}),
  };
}

/**
 * GameUPC fills missing artwork with its own generic pack shot. It must not
 * become the item cover: a later retailer or BoardGameGeek image is better
 * than a grey placeholder box.
 */
function gameUpcCover(info: GameUpcInfo): string | undefined {
  const url = info.image_url || info.thumbnail_url;
  return url && !/gameupc\.com\/assets\/img\/blank_box/i.test(url) ? url : undefined;
}

function bggPictureId(url?: string): string | undefined {
  return url?.match(
    /cf\.geekdo-images\.com\/.*?\/pic(\d+)\.(?:jpe?g|png|webp|gif|avif)(?:\?|$)/i,
  )?.[1];
}

/**
 * GameUPC exposes each BoardGameGeek edition's image URL. The API's own
 * `image_url` is the representative box (often a 3D render), while an edition
 * image is frequently the flat front cover of the printing that was scanned.
 */
function gameUpcCoverCandidates(
  info: GameUpcInfo,
  language?: string,
  versionId?: number,
): CoverCandidate[] {
  const candidates: CoverCandidate[] = [];
  const seen = new Set<string>();
  const add = (url: string | undefined, position: number, prior: number) => {
    if (url && /gameupc\.com\/assets\/img\/blank_box/i.test(url)) return;
    const candidate = coverCandidate(url, 'boardgamegeek.com', position, prior);
    if (!candidate) return;
    const pic = bggPictureId(candidate.url);
    if (pic) {
      if (seen.has(pic)) return;
      seen.add(pic);
    }
    candidates.push(candidate);
  };

  add(info.image_url, 0, 2);
  add(info.thumbnail_url, info.image_url ? 1 : 0, 2);

  const versions = (info.versions ?? [])
    .map((version) => {
      const exact =
        version.version_id !== undefined && version.version_id === versionId;
      const sameLanguage =
        Boolean(language) &&
        languageLabel(version.language ?? '') === language;
      // BGG only signs a 200x150 URL for an edition cover. The base +8 cancels
      // the generic thumbnail penalty; exact editions and languages stay ahead.
      let prior = 8;
      if (exact) prior += 12;
      if (sameLanguage) prior += 8;
      else if (version.language) prior -= 4;
      return { version, prior, confidence: version.confidence ?? 0 };
    })
    .sort((a, b) => b.prior - a.prior || b.confidence - a.confidence);

  for (const { version, prior } of versions) {
    add(version.image_url ?? version.thumbnail_url, 1, prior);
  }

  return candidates.slice(0, 20);
}

/**
 * Pick the BoardGameGeek record that belongs to the item we already resolved.
 * GameUPC's first suggestion can be wrong (it offered "Heritage" for a
 * "Chapters" UPC at 29%); a lower entry that matches the title exactly wins.
 */
function bggInfoForTitle(
  payload: GameUpcResponse | undefined,
  title: string,
): GameUpcInfo | undefined {
  const infos = payload?.bgg_info ?? [];
  if (!infos.length) return undefined;

  const first = infos[0];
  if (first.name && strongTitleMatch(title, first.name)) return first;

  const strong = infos.find(
    (info) => info.name && strongTitleMatch(title, info.name),
  );
  if (strong) return strong;

  // A translated title ("La Resistencia: Avalon" vs "The Resistance: Avalon")
  // shares only one word; trust the top suggestion for its covers when GameUPC
  // was reasonably confident. Covers are still scored before they replace
  // anything, and only a strong title match is allowed to reach BGG metadata.
  if (
    first.name &&
    titlesOverlap(title, first.name) &&
    (first.confidence ?? 0) >= 60
  ) {
    return first;
  }

  return undefined;
}

function itemFromGameUpc(
  info: GameUpcInfo,
  payload: GameUpcResponse,
  code: NormalizedBarcode,
): AdapterItem {
  const version = info.versions?.[0];
  const status = payload.bgg_info_status;
  const coverUrl = gameUpcCover(info);
  // Only trust the version language when GameUPC matched the exact version.
  // Otherwise the first version in the list can be an unrelated printing.
  const language =
    info.version_status === 'verified'
      ? languageLabel(version?.language ?? '') || undefined
      : undefined;
  const versionId =
    info.version_status === 'verified' ? version?.version_id : undefined;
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
    coverUrl,
    coverCandidates: gameUpcCoverCandidates(info, language, versionId),
    sourceUrl:
      info.page_url ??
      (info.id ? `https://boardgamegeek.com/boardgame/${info.id}` : ''),
    sourceName: 'boardgamegeek.com',
    sourceNote: note,
    language,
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
    coverCandidates: candidatesFromUrls([info.image], 'go-upc.com', () => -2),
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
    coverCandidates: mergeCoverCandidates(base.coverCandidates, extra.coverCandidates),
    players: extra.players || base.players,
    playTime: extra.playTime || base.playTime,
    ageGroup: extra.ageGroup || base.ageGroup,
    boxLengthMm: extra.boxLengthMm || base.boxLengthMm,
    boxWidthMm: extra.boxWidthMm || base.boxWidthMm,
    boxDepthMm: extra.boxDepthMm || base.boxDepthMm,
    boxWeightG: extra.boxWeightG || base.boxWeightG,
    boxVersionId: extra.boxVersionId ?? base.boxVersionId,
    boxSizeSource: extra.boxSizeSource || base.boxSizeSource,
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

    // Only take images from a page that is about this barcode (or at least
    // about the same title). A shop search can return an unrelated product.
    const pageMatches =
      html.includes(code.digits) || strongTitleMatch(page.title, result.title);
    if (!pageMatches) continue;

    const coverUrls = retailerPageCoverUrls(result.host, page);
    return {
      barcode: code.digits,
      upc: code.kind === 'upc' ? code.digits : undefined,
      title: page.title || result.title,
      creators: page.creators,
      publisher: page.publisher || page.brand || '',
      publishDate: page.published ? page.published.slice(0, 10) : '',
      description: page.description || result.snippet,
      price: page.price,
      coverUrl: coverUrls[0] ?? page.image,
      coverCandidates: candidatesFromUrls(
        coverUrls,
        result.host,
        (url) => retailerUrlPrior(result.host, url),
      ),
      sourceUrl: result.url,
      sourceName: result.host,
      language: languageFromPage(html, page, result),
    };
  }

  return null;
}

/**
 * Devir publishes a flat "-frontflat" image, but its page is not always in
 * the generic search results. The publisher search endpoint finds it by
 * barcode. This is deliberately scoped to Devir; other shops keep the
 * generic first-page policy.
 */
async function lookupDevirCover(
  item: AdapterItem,
  code: NormalizedBarcode,
): Promise<{ url: string; candidates: NonNullable<AdapterItem['coverCandidates']> } | null> {
  const searchHtml = await fetchText(devirSearchUrl(code.digits), 8000);
  if (!searchHtml) return null;

  const productUrl = devirProductUrlFromHtml(searchHtml);
  if (!productUrl) return null;

  const html = await fetchText(productUrl, 8000);
  if (!html || !html.includes(code.digits)) return null;

  const page = extractPage(html, productUrl, item.title, '');
  const urls = retailerPageCoverUrls('deviramericas.com', page);
  if (!urls.length) return null;

  return {
    url: urls[0],
    candidates: candidatesFromUrls(
      urls,
      'deviramericas.com',
      (url) => retailerUrlPrior('deviramericas.com', url),
    ),
  };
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

      // Images are held to a stricter match than text fields. Otherwise a
      // vague title search ("Quest") can attach a Warhammer Quest cover.
      const sameGameForCover =
        html.includes(code.digits) || strongTitleMatch(next.title, page.title);
      const coverUrls = sameGameForCover
        ? retailerPageCoverUrls(result.host, page)
        : [];
      if (coverUrls.length) {
        next.coverCandidates = mergeCoverCandidates(
          next.coverCandidates,
          candidatesFromUrls(
            coverUrls,
            result.host,
            (url) => retailerUrlPrior(result.host, url),
          ),
        );
      }

      if (!next.creators && page.creators) next.creators = page.creators;
      if (!next.description && page.description) next.description = page.description;
      if (!next.publisher && (page.publisher || page.brand)) {
        next.publisher = page.publisher || page.brand;
      }
      if (coverUrls[0] && (!next.coverUrl || preferRetailerCover(result.host))) {
        next.coverUrl = coverUrls[0];
      }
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

/**
 * GameUPC answers "choose_from_bgg_info_or_search" when it has a ranked list
 * rather than one verified match. A candidate that is both plausible on its own
 * and well ahead of every alternative is still usable: the review form repeats
 * the confidence as a caveat. This catches boxes such as Vampire: The
 * Masquerade – CHAPTERS: Exclusive Miniatures (66% against a 17% runner-up)
 * that GameUPC never marks as verified.
 */
const GAMEUPC_CLEAR_LEADER_CONFIDENCE = 50;
const GAMEUPC_CLEAR_LEADER_MARGIN = 2;

function isClearGameUpcLeader(infos: GameUpcInfo[], confidence: number): boolean {
  if (confidence < GAMEUPC_CLEAR_LEADER_CONFIDENCE) return false;
  const runnerUp = infos
    .slice(1)
    .reduce((highest, info) => Math.max(highest, info.confidence ?? 0), 0);
  return confidence >= GAMEUPC_CLEAR_LEADER_MARGIN * Math.max(runnerUp, 1);
}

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
  const infos = Array.isArray(payload?.bgg_info) ? payload.bgg_info : [];
  const confidence = info?.confidence ?? 0;
  const verifiedVersion =
    info?.version_status === 'verified' ? info.versions?.[0] : undefined;
  const trusted =
    Boolean(info?.name) &&
    (payload?.bgg_info_status === 'verified' ||
      confidence >= GAMEUPC_TRUSTED_CONFIDENCE ||
      isClearGameUpcLeader(infos, confidence));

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
    const sameGame = strongTitleMatch(item.title, goUpc.title);
    if (sameGame) {
      item.coverCandidates = mergeCoverCandidates(
        item.coverCandidates,
        candidatesFromUrls([goUpc.image], 'go-upc.com', () => -2),
      );
    }
    if (!item.coverUrl && goUpc.image && sameGame) item.coverUrl = goUpc.image;
    if (!item.description && goUpc.description) item.description = goUpc.description;
    if (!item.publisher && goUpc.brand) item.publisher = goUpc.brand;
  }

  // GameUPC's first BGG suggestion is not always the item that was resolved
  // (a "Chapters" UPC also lists "Heritage"). Add the edition covers of the
  // record whose title really matches, and let a strong match reach BGG.
  const coverInfo = payload ? bggInfoForTitle(payload, item.title) : undefined;
  if (coverInfo) {
    item.coverCandidates = mergeCoverCandidates(
      item.coverCandidates,
      gameUpcCoverCandidates(coverInfo, item.language),
    );
    if (!bggId && coverInfo.name && strongTitleMatch(item.title, coverInfo.name)) {
      const id = Number(coverInfo.id);
      if (Number.isFinite(id) && id > 0) bggId = id;
    }
  }

  if (bggId && settings.bggToken) {
    const bgg = await lookupBgg(bggId, settings.bggToken, {
      versionId: verifiedVersion?.version_id,
      language: verifiedVersion?.language ?? item.language,
      year: String(verifiedVersion?.published ?? item.publishDate ?? '').slice(0, 4),
    });
    if (bgg) item = mergeItem(item, bgg);
  }

  // The publisher lookup runs alongside the generic retailer fill, so a Devir
  // game does not wait for one search and then the other.
  const devirCover =
    isDevirPublisher(item.publisher) && item.sourceName !== 'deviramericas.com'
      ? lookupDevirCover(item, code).catch(() => null)
      : Promise.resolve(null);

  if (!item.description || !item.publisher || !item.language) {
    item = await fillFromRetailer(item, code);
  }

  const devir = await devirCover;
  if (devir) {
    item.coverUrl = devir.url;
    item.coverCandidates = mergeCoverCandidates(item.coverCandidates, devir.candidates);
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
    'Looks up a UPC on GameUPC and Go-UPC, enriches with BoardGameGeek when an API token is set, and falls back to board game shops.',
  itemType: 'boardgame',
  accepts: (code) => code.kind === 'upc' || code.kind === 'ean13',
  resolve: (code, settings) => resolveGame(code, settings),
  defaults,
};
