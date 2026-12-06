import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { decode as decodeJpeg } from 'jpeg-js';

const cache = new Map<string, string>();
const pending = new Map<string, Promise<string | undefined>>();

/** A cached, ready-to-use spine colour for a jacket URL. */
export function cachedSpineColor(url?: string): string | undefined {
  return url ? cache.get(url) : undefined;
}

/**
 * Sample a solid spine colour from the jacket a little inside its left edge.
 * The literal edge often contains a printed cream border, so the sample starts
 * at 12.5% and stops at 25% of the width.
 */
export function loadSpineColor(url?: string): Promise<string | undefined> {
  if (!url) return Promise.resolve(undefined);
  const ready = cache.get(url);
  if (ready) return Promise.resolve(ready);
  const inFlight = pending.get(url);
  if (inFlight) return inFlight;

  const task = (async () => {
    try {
      const loaded = await ImageManipulator.manipulate(url, {
        maxWidth: 48,
        maxHeight: 48,
      }).renderAsync();
      const saved = await loaded.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
      const bytes = await new File(saved.uri).bytes();
      const decoded = decodeJpeg(bytes, { useTArray: true, formatAsRGBA: true });
      const { width, height, data } = decoded;
      if (!width || !height) return undefined;

      const x0 = Math.max(0, Math.floor(width * 0.125));
      const x1 = Math.min(width - 1, Math.ceil(width * 0.25));
      const y0 = Math.max(0, Math.floor(height * 0.125));
      const y1 = Math.min(height - 1, Math.ceil(height * 0.875));
      // Pick the dominant quantized colour in the inner edge band, not the
      // average: the average is pulled towards the illustration, the dominant
      // colour is the board/background the spine is made from.
      const buckets = new Map<number, { r: number; g: number; b: number; count: number }>();
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const offset = (y * width + x) * 4;
          const r = data[offset];
          const g = data[offset + 1];
          const b = data[offset + 2];
          const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
          const bucket = buckets.get(key);
          if (bucket) {
            bucket.r += r;
            bucket.g += g;
            bucket.b += b;
            bucket.count += 1;
          } else {
            buckets.set(key, { r, g, b, count: 1 });
          }
        }
      }
      let dominant: { r: number; g: number; b: number; count: number } | undefined;
      for (const bucket of buckets.values()) {
        if (!dominant || bucket.count > dominant.count) dominant = bucket;
      }
      if (!dominant) return undefined;
      // A spine sits in the shadow of the boards; keep it a little denser than the art.
      const tone = 0.88;
      const color = `rgb(${Math.round((dominant.r / dominant.count) * tone)},${Math.round(
        (dominant.g / dominant.count) * tone,
      )},${Math.round((dominant.b / dominant.count) * tone)})`;
      cache.set(url, color);
      return color;
    } catch {
      return undefined;
    } finally {
      pending.delete(url);
    }
  })();

  pending.set(url, task);
  return task;
}
