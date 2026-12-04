import AsyncStorage from '@react-native-async-storage/async-storage';

/** Where a box profile came from, so the UI can avoid claiming false precision. */
export type BoxSizeSource = 'bgg-version' | 'bgg-representative' | 'manual';

export interface BoxSize {
  lengthMm: number;
  widthMm: number;
  depthMm: number;
  weightG?: number;
  /** BGG boardgameversion id when the profile is an exact edition. */
  versionId?: number;
  source: BoxSizeSource;
  updatedAt: number;
}

export type BoxSizeMap = Record<string, BoxSize>;

const STORAGE_KEY = 'libib-helper:box-sizes:v1';
const MAX_ENTRIES = 2000;

let cache: BoxSizeMap | null = null;
let loading: Promise<BoxSizeMap> | null = null;

function digits(value: string | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

/**
 * A scanned barcode can be stored in any of Libib's identifier fields. Keep
 * every normalized form so a cached box profile still matches later.
 */
export function boxKeysFor(item: {
  barcode?: string;
  upc?: string;
  isbn13?: string;
  isbn10?: string;
}): string[] {
  const keys = new Set<string>();
  for (const value of [item.barcode, item.upc, item.isbn13, item.isbn10]) {
    const key = digits(value);
    if (key.length >= 8) keys.add(key);
  }
  return Array.from(keys);
}

/** Build a cache entry from adapter fields, or null when dimensions are incomplete. */
export function boxSizeFromItem(item: {
  boxLengthMm?: number;
  boxWidthMm?: number;
  boxDepthMm?: number;
  boxWeightG?: number;
  boxVersionId?: number;
  boxSizeSource?: BoxSizeSource;
}): BoxSize | null {
  const { boxLengthMm, boxWidthMm, boxDepthMm } = item;
  if (
    !boxLengthMm ||
    !boxWidthMm ||
    !boxDepthMm ||
    ![boxLengthMm, boxWidthMm, boxDepthMm].every(
      (value) => Number.isFinite(value) && value > 0,
    )
  ) {
    return null;
  }

  return {
    lengthMm: Math.round(boxLengthMm),
    widthMm: Math.round(boxWidthMm),
    depthMm: Math.round(boxDepthMm),
    weightG:
      item.boxWeightG && Number.isFinite(item.boxWeightG) && item.boxWeightG > 0
        ? Math.round(item.boxWeightG)
        : undefined,
    versionId: item.boxVersionId,
    source: item.boxSizeSource ?? 'bgg-version',
    updatedAt: Date.now(),
  };
}

export function findBoxSize(
  map: BoxSizeMap,
  item: { barcode?: string; upc?: string; isbn13?: string; isbn10?: string },
): BoxSize | undefined {
  for (const key of boxKeysFor(item)) {
    const box = map[key];
    if (box) return box;
  }
  return undefined;
}

export function formatBoxSize(box: BoxSize | undefined): string {
  if (!box) return '';
  return `${box.lengthMm} × ${box.widthMm} × ${box.depthMm} mm`;
}

export function formatBoxWeight(box: BoxSize | undefined): string {
  if (!box?.weightG) return '';
  return box.weightG >= 1000
    ? `${(box.weightG / 1000).toFixed(2)} kg`
    : `${box.weightG} g`;
}

function isBoxSize(value: unknown): value is BoxSize {
  if (!value || typeof value !== 'object') return false;
  const box = value as Partial<BoxSize>;
  return (
    Number.isFinite(box.lengthMm) &&
    Number.isFinite(box.widthMm) &&
    Number.isFinite(box.depthMm) &&
    (box.lengthMm ?? 0) > 0 &&
    (box.widthMm ?? 0) > 0 &&
    (box.depthMm ?? 0) > 0 &&
    typeof box.updatedAt === 'number' &&
    (box.source === 'bgg-version' ||
      box.source === 'bgg-representative' ||
      box.source === 'manual')
  );
}

export async function loadBoxSizes(): Promise<BoxSizeMap> {
  if (cache) return cache;
  if (loading) return loading;

  loading = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      const map: BoxSizeMap = {};
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
          if (isBoxSize(value)) map[key] = value;
        }
      }
      cache = map;
      return map;
    } catch {
      cache = {};
      return cache;
    } finally {
      loading = null;
    }
  })();

  return loading;
}

export async function rememberBoxSize(keys: string[], box: BoxSize): Promise<void> {
  const unique = Array.from(new Set(keys.filter(Boolean)));
  if (!unique.length) return;

  const map = await loadBoxSizes();
  for (const key of unique) map[key] = box;

  const entries = Object.entries(map);
  if (entries.length > MAX_ENTRIES) {
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    cache = Object.fromEntries(entries.slice(0, MAX_ENTRIES));
  } else {
    cache = map;
  }

  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(cache));
}

/** Test/reset hook; also useful if the cached profiles ever need to be rebuilt. */
export function clearBoxSizeCache(): void {
  cache = null;
  loading = null;
}
