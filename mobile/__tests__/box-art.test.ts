import {
  boxPaletteFromPixels,
  cachedBoxPalette,
  loadBoxPalette,
} from '../src/shelves/boxArt';

function bitmap(
  width: number,
  height: number,
  paint: (x: number, y: number) => [number, number, number, number?],
): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a = 255] = paint(x, y);
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = a;
    }
  }
  return data;
}

describe('boxPaletteFromPixels', () => {
  it('finds the field, a contrasting accent and light ink', () => {
    const data = bitmap(10, 10, (_x, y) => {
      if (y < 6) return [0x12, 0x3b, 0x46]; // deep teal field
      if (y < 8) return [0xe0, 0x7a, 0x4f]; // coral accent
      return [0xf2, 0xdf, 0xb9]; // cream title panel
    });
    const palette = boxPaletteFromPixels(data, 10, 10);
    expect(palette.base).toBe('#123b46');
    expect(palette.accent).toBe('#e07a4f');
    expect(palette.ink).toBe('#F7ECD8');
  });

  it('keeps a light field light and switches to dark ink', () => {
    const data = bitmap(8, 8, () => [0xf2, 0xdf, 0xb9]);
    const palette = boxPaletteFromPixels(data, 8, 8);
    expect(palette.base).toBe('#f2dfb9');
    expect(palette.ink).toBe('#22160E');
    expect(palette.accent).not.toBe('');
  });

  it('lifts a nearly black field so the print is visible', () => {
    const data = bitmap(8, 8, (_x, y) => (y < 6 ? [5, 15, 20] : [0xe0, 0x7a, 0x4f]));
    const palette = boxPaletteFromPixels(data, 8, 8);
    expect(palette.base).not.toBe('#050f14');
    expect(palette.accent).toBe('#e07a4f');
    expect(palette.ink).toBe('#F7ECD8');
  });

  it('falls back for empty or fully transparent bitmaps', () => {
    expect(boxPaletteFromPixels(new Uint8Array(0), 0, 0)).toEqual({
      base: '#3A2C20',
      accent: '#C9A24A',
      ink: '#F2E5CE',
    });
    const transparent = bitmap(8, 8, () => [10, 20, 30, 0]);
    expect(boxPaletteFromPixels(transparent, 8, 8)).toEqual({
      base: '#3A2C20',
      accent: '#C9A24A',
      ink: '#F2E5CE',
    });
  });

  it('is deterministic', () => {
    const data = bitmap(6, 6, (x, y) => (x + y < 6 ? [0x12, 0x3b, 0x46] : [0xe0, 0x7a, 0x4f]));
    expect(boxPaletteFromPixels(data, 6, 6)).toEqual(boxPaletteFromPixels(data, 6, 6));
  });

  it('has no palette for a missing cover URL', async () => {
    expect(cachedBoxPalette()).toBeUndefined();
    await expect(loadBoxPalette()).resolves.toBeUndefined();
  });
});
