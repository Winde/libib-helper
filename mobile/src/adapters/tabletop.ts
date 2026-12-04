import type { NormalizedBarcode } from '../isbn';
import type { AdapterItem, AdapterSettings, LookupAdapter } from './types';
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
  'miniaturemarket.com',
  'gamenerdz.com',
  'coolstuffinc.com',
  'meeplemart.com',
  '401games.ca',
  'frontlinehobbies.com.au',
  'boardgameoracle.com',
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
    language: info.version_status === 'verified' ? version?.language : undefined,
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
      language: page.language,
    };
  }

  return null;
}

async function fillFromRetailer(
  item: AdapterItem,
  code: NormalizedBarcode,
): Promise<AdapterItem> {
  if (item.description && item.publisher && item.coverUrl && item.price) return item;

  const query = item.title || code.digits;
  const results = (await searchWeb(query, GAME_SHOPS)).filter(
    (result) => result.score > 0,
  );
  let next = { ...item };

  for (const result of results.slice(0, 4)) {
    const html = await fetchText(result.url);
    if (!html) continue;

    const page = extractPage(html, result.url, result.title, result.snippet);
    if (!next.creators && page.creators) next.creators = page.creators;
    if (!next.description && page.description) next.description = page.description;
    if (!next.publisher && (page.publisher || page.brand)) {
      next.publisher = page.publisher || page.brand;
    }
    if (!next.coverUrl && page.image) next.coverUrl = page.image;
    if (!next.price && page.price) next.price = page.price;
    if (!next.publishDate && page.published) next.publishDate = page.published.slice(0, 10);
    if (!next.language && page.language) next.language = page.language;

    if (next.description && next.publisher) break;
  }

  return next;
}

async function resolveGame(
  code: NormalizedBarcode,
  settings: AdapterSettings,
): Promise<AdapterItem | null> {
  let item: AdapterItem | null = null;
  let bggId: number | undefined;

  const gameUpc = await lookupGameUpc(
    code.digits,
    settings.gameUpcKey || GAMEUPC_TEST_KEY,
  );
  if (gameUpc?.info?.name) {
    item = itemFromGameUpc(gameUpc.info, gameUpc.payload, code);
    const id = Number(gameUpc.info.id);
    bggId = Number.isFinite(id) && id > 0 ? id : undefined;
  }

  if (!item) item = await fromRetailer(code);
  if (!item) return null;

  if (bggId && settings.bggToken) {
    const bgg = await lookupBgg(bggId, settings.bggToken);
    if (bgg) item = mergeItem(item, bgg);
  }

  if (!settings.bggToken || !item.description || !item.publisher) {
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
    'Looks up a UPC on GameUPC, enriches it with BoardGameGeek when an API token is set, and falls back to board game shops.',
  itemType: 'boardgame',
  accepts: (code) => code.kind === 'upc' || code.kind === 'ean13',
  resolve: (code, settings) => resolveGame(code, settings),
  defaults,
};
