import { onlyDigits, type NormalizedBarcode } from '../isbn';
import { languageLabel } from '../tags';
import type { AdapterItem } from './types';
import { fetchJson, fetchText, jsonLdItems, stripTags } from './web';

const STORE_URL = 'https://deviramericas.com/wp-json/wc/store/products';
const PAGE_SIZE = 100;
const MAX_PAGES = 20;

interface DevirCatalogEntry {
  name: string;
  permalink: string;
  description: string;
}

interface DevirCatalog {
  products: Record<string, DevirCatalogEntry>;
}

let catalog: DevirCatalog | null = null;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : null;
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
 * Fetches Devir's full product catalogue and indexes it by SKU. The catalogue
 * is currently ~650 products / 7 pages, so this runs once per app session and
 * then barcode lookups are local and deterministic.
 */
async function fetchCatalog(): Promise<DevirCatalog | null> {
  const products: Record<string, DevirCatalogEntry> = {};

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const payload = await fetchJson(
      `${STORE_URL}?per_page=${PAGE_SIZE}&page=${page}`,
      15000,
    );
    if (!Array.isArray(payload)) return null;
    if (payload.length === 0) break;

    for (const raw of payload) {
      const record = asRecord(raw);
      if (!record) continue;

      const sku = typeof record.sku === 'string' ? onlyDigits(record.sku) : '';
      const name = typeof record.name === 'string' ? stripTags(record.name) : '';
      const permalink =
        typeof record.permalink === 'string' ? record.permalink : '';
      const description =
        typeof record.description === 'string'
          ? stripTags(record.description)
          : typeof record.short_description === 'string'
            ? stripTags(record.short_description)
            : '';

      if (sku && name && permalink) {
        products[sku.padStart(13, '0')] = { name, permalink, description };
      }
    }

    if (payload.length < PAGE_SIZE) break;
  }

  return Object.keys(products).length > 0 ? { products } : null;
}

async function loadCatalog(): Promise<DevirCatalog | null> {
  if (catalog) return catalog;
  catalog = await fetchCatalog();
  return catalog;
}

/**
 * Barcode-first Devir lookup. The barcode is the key; the title is never used
 * to find the product. This resolves Spanish Devir editions even when GameUPC,
 * Go-UPC and web search are unavailable.
 */
export async function lookupDevirProduct(
  code: NormalizedBarcode,
): Promise<AdapterItem | null> {
  // Devir's Spanish catalogue uses 84-prefix EANs. Skip the catalogue load for
  // every non-Spanish UPC.
  if (!code.digits.startsWith('84')) return null;

  const data = await loadCatalog();
  if (!data) return null;

  const entry = data.products[code.digits.padStart(13, '0')];
  if (!entry) return null;

  let title = entry.name;
  let description = entry.description;
  let coverUrl: string | undefined;
  let publisher = 'Devir';
  let language: string | undefined;
  let players: string | undefined;
  let playTime: string | undefined;
  let ageGroup: string | undefined;

  const html = await fetchText(entry.permalink, 12000);
  if (html) {
    const items = jsonLdItems(html);
    const product = items.find((item) => {
      const rawType = item['@type'];
      const type = (Array.isArray(rawType) ? rawType.join(' ') : String(rawType)).toLowerCase();
      return type.includes('product');
    });

    if (product) {
      if (typeof product.name === 'string' && product.name) {
        title = stripTags(product.name);
      }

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

  return {
    barcode: code.digits,
    upc: code.kind === 'upc' ? code.digits : undefined,
    title,
    creators: '',
    publisher,
    publishDate: '',
    description,
    price: '',
    coverUrl,
    sourceUrl: entry.permalink,
    sourceName: 'deviramericas.com',
    language,
    players,
    playTime,
    ageGroup,
  };
}
