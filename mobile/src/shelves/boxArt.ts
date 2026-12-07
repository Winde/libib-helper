import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { decode as decodeJpeg } from 'jpeg-js';

/** The three colours the edge print is generated from. */
export interface BoxPalette {
  /** Common chromatic field colour of the cover. */
  base: string;
  /** Contrasting accent, used for the motif. */
  accent: string;
  /** Light or dark ink for rules and small marks. */
  ink: string;
}

const FALLBACK: BoxPalette = {
  base: '#3A2C20',
  accent: '#C9A24A',
  ink: '#F2E5CE',
};

const cache = new Map<string, BoxPalette>();
const pending = new Map<string, Promise<BoxPalette | undefined>>();

type Rgb = { r: number; g: number; b: number };

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function toHex(color: Rgb): string {
  return (
    '#' +
    [color.r, color.g, color.b]
      .map((value) => clampByte(value).toString(16).padStart(2, '0'))
      .join('')
  );
}

function luminance(color: Rgb): number {
  return (0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b) / 255;
}

function saturation(color: Rgb): number {
  const max = Math.max(color.r, color.g, color.b);
  const min = Math.min(color.r, color.g, color.b);
  return max > 0 ? (max - min) / max : 0;
}

function hue(color: Rgb): number {
  const r = color.r / 255;
  const g = color.g / 255;
  const b = color.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return 0;
  let value: number;
  if (max === r) value = ((g - b) / delta) % 6;
  else if (max === g) value = (b - r) / delta + 2;
  else value = (r - g) / delta + 4;
  value /= 6;
  return value < 0 ? value + 1 : value;
}

function hueGap(a: Rgb, b: Rgb): number {
  const delta = Math.abs(hue(a) - hue(b));
  return Math.min(delta, 1 - delta);
}

function colorDistance(a: Rgb, b: Rgb): number {
  return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
}

/**
 * Pick the edge-print palette from a small RGBA bitmap. The base is the common
 * chromatic field (preferring a darker colour, so a cream title panel does not
 * win just for being a big flat area). The accent is the most saturated colour
 * that contrasts in hue and luminance; ink is fixed light or dark.
 */
export function boxPaletteFromPixels(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): BoxPalette {
  if (!width || !height || data.length < width * height * 4) return FALLBACK;

  const buckets = new Map<number, Rgb & { count: number }>();
  let total = 0;
  for (let index = 0; index < width * height; index += 1) {
    const offset = index * 4;
    const alpha = data[offset + 3];
    if (alpha !== undefined && alpha < 16) continue;
    const r = data[offset];
    const g = data[offset + 1];
    const b = data[offset + 2];
    if (r + g + b < 30) continue;
    // Coarse buckets merge gradient bands into one field colour.
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      bucket.count += 1;
    } else {
      buckets.set(key, { r, g, b, count: 1 });
    }
    total += 1;
  }
  if (!total || !buckets.size) return FALLBACK;

  const palette = [...buckets.values()]
    .map((bucket) => ({
      r: bucket.r / bucket.count,
      g: bucket.g / bucket.count,
      b: bucket.b / bucket.count,
      count: bucket.count,
    }))
    .sort((a, b) => b.count - a.count);

  let base = palette[0];
  let baseScore = -1;
  for (const color of palette.slice(0, 40)) {
    const share = color.count / total;
    if (share < 0.004 || saturation(color) < 0.25) continue;
    const score = share * (1.55 - luminance(color));
    if (score > baseScore) {
      baseScore = score;
      base = color;
    }
  }

  let accent: Rgb | undefined;
  let accentScore = -Infinity;
  for (const color of palette.slice(0, 48)) {
    const share = color.count / total;
    if (share < 0.002) continue;
    if (colorDistance(color, base) < 55) continue;
    const l = luminance(color);
    if (l < 0.22 || l > 0.92) continue;
    const score =
      Math.pow(saturation(color), 1.4) * (0.45 + share * 6) +
      0.28 * (1 - Math.abs(l - 0.55)) +
      0.8 * hueGap(base, color);
    if (score > accentScore) {
      accentScore = score;
      accent = color;
    }
  }
  if (accent && saturation(accent) < 0.18) accent = undefined;
  const baseLuminance = luminance(base);
  const accentColor =
    accent ??
    (baseLuminance > 0.6
      ? {
          r: clampByte(base.r * 0.32),
          g: clampByte(base.g * 0.32),
          b: clampByte(base.b * 0.32),
        }
      : {
          r: clampByte(base.r * 1.35 + 34),
          g: clampByte(base.g * 1.35 + 34),
          b: clampByte(base.b * 1.35 + 34),
        });

  const field =
    baseLuminance < 0.055
      ? {
          r: clampByte(base.r * 1.8 + 18),
          g: clampByte(base.g * 1.8 + 18),
          b: clampByte(base.b * 1.8 + 18),
        }
      : base;

  return {
    base: toHex(field),
    accent: toHex(accentColor),
    ink: luminance(field) > 0.52 ? '#22160E' : '#F7ECD8',
  };
}

/** A palette already decoded for this cover, if one is available. */
export function cachedBoxPalette(url?: string): BoxPalette | undefined {
  return url ? cache.get(url) : undefined;
}

/** Decode a small copy of the cover and cache its edge-print palette. */
export function loadBoxPalette(url?: string): Promise<BoxPalette | undefined> {
  if (!url) return Promise.resolve(undefined);
  const ready = cache.get(url);
  if (ready) return Promise.resolve(ready);
  const inFlight = pending.get(url);
  if (inFlight) return inFlight;

  const task = (async () => {
    try {
      const loaded = await ImageManipulator.manipulate(url, {
        maxWidth: 40,
        maxHeight: 40,
      }).renderAsync();
      const saved = await loaded.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
      const bytes = await new File(saved.uri).bytes();
      const decoded = decodeJpeg(bytes, { useTArray: true, formatAsRGBA: true });
      const palette = boxPaletteFromPixels(decoded.data, decoded.width, decoded.height);
      cache.set(url, palette);
      return palette;
    } catch {
      return undefined;
    } finally {
      pending.delete(url);
    }
  })();

  pending.set(url, task);
  return task;
}
