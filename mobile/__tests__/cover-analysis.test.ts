import { analyzeCover, imageHasAlpha } from '../src/coverAnalysis';

type Rgb = [number, number, number];

function canvas(width: number, height: number, color: Rgb = [255, 255, 255]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    data[index * 4] = color[0];
    data[index * 4 + 1] = color[1];
    data[index * 4 + 2] = color[2];
    data[index * 4 + 3] = 255;
  }
  return data;
}

function fillRect(
  data: Uint8Array,
  width: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: Rgb,
) {
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const offset = (y * width + x) * 4;
      data[offset] = color[0];
      data[offset + 1] = color[1];
      data[offset + 2] = color[2];
    }
  }
}

describe('analyzeCover', () => {
  it('recognizes a flat, padded cover and computes a crop', () => {
    const width = 96;
    const height = 96;
    const data = canvas(width, height);
    fillRect(data, width, 15, 5, 80, 90, [40, 80, 150]);

    const result = analyzeCover(data, width, height, 250_000);

    expect(result.flat).toBe(true);
    expect(result.fullBleed).toBe(false);
    expect(result.score).toBeGreaterThan(100);
    expect(result.fill).toBeGreaterThan(0.95);
    expect(result.straight).toBeGreaterThan(0.95);
    expect(result.crop).toMatchObject({
      x: expect.any(Number),
      y: expect.any(Number),
      width: expect.any(Number),
      height: expect.any(Number),
    });
    expect(result.crop?.x).toBeLessThan(0.2);
    expect(result.crop?.y).toBeLessThan(0.1);
    expect(result.crop?.x).toBeGreaterThan(result.bbox.x);
    expect(result.crop?.y).toBeGreaterThan(result.bbox.y);
    expect((result.crop?.x ?? 0) + (result.crop?.width ?? 0)).toBeLessThan(
      result.bbox.x + result.bbox.width,
    );
  });

  it('ignores stray pixels when finding the crop rectangle', () => {
    const width = 96;
    const height = 96;
    const data = canvas(width, height);
    fillRect(data, width, 15, 5, 80, 90, [40, 80, 150]);
    for (const [x, y] of [
      [5, 50],
      [90, 50],
      [50, 2],
      [50, 93],
    ]) {
      const offset = (y * width + x) * 4;
      data[offset] = 10;
      data[offset + 1] = 10;
      data[offset + 2] = 10;
    }

    const result = analyzeCover(data, width, height, 250_000);

    expect(result.flat).toBe(true);
    expect(result.bbox.x).toBeGreaterThan(0.14);
    expect(result.bbox.y).toBeGreaterThan(0.04);
    expect(result.bbox.width).toBeLessThan(0.72);
    expect(result.bbox.height).toBeLessThan(0.94);
  });

  it('scores a 3D box silhouette below a flat cover', () => {
    const width = 96;
    const height = 96;
    const data = canvas(width, height);

    // Front face plus a slanted spine, like a photographed box.
    fillRect(data, width, 35, 10, 78, 86, [40, 80, 150]);
    for (let y = 15; y <= 90; y += 1) {
      const shift = Math.floor((y - 15) * 0.2);
      fillRect(data, width, 20 + shift, y, 35 + shift, y, [30, 60, 110]);
    }

    const result = analyzeCover(data, width, height, 250_000);

    expect(result.flat).toBe(false);
    expect(result.cornerMin).toBeLessThan(0.5);
    expect(result.score).toBeLessThan(80);
  });

  it('treats full-bleed art as good and a wide banner as bad', () => {
    const portrait = canvas(96, 128, [10, 10, 10]);
    for (let y = 0; y < 128; y += 1) {
      for (let x = 0; x < 96; x += 1) {
        const offset = (y * 96 + x) * 4;
        portrait[offset] = (x * 7 + y * 3) % 255;
        portrait[offset + 1] = (x * 3 + y * 11) % 255;
        portrait[offset + 2] = (x * 13 + y * 5) % 255;
      }
    }
    const full = analyzeCover(portrait, 96, 128);
    expect(full.fullBleed).toBe(true);
    expect(full.flat).toBe(false);
    expect(full.score).toBe(82);

    const wide = canvas(192, 96, [10, 10, 10]);
    for (let y = 0; y < 96; y += 1) {
      for (let x = 0; x < 192; x += 1) {
        const offset = (y * 192 + x) * 4;
        wide[offset] = (x * 7 + y * 3) % 255;
        wide[offset + 1] = (x * 3 + y * 11) % 255;
        wide[offset + 2] = (x * 13 + y * 5) % 255;
      }
    }
    expect(analyzeCover(wide, 192, 96).score).toBe(34);
  });

  it('accepts a landscape board game cover as full-bleed art', () => {
    // A 1.38:1 card-game box front; this used to be treated as a banner.
    const width = 138;
    const height = 100;
    const data = canvas(width, height, [10, 10, 10]);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        data[offset] = (x * 5 + y * 3) % 255;
        data[offset + 1] = (x * 3 + y * 7) % 255;
        data[offset + 2] = (x * 11 + y * 5) % 255;
      }
    }

    const result = analyzeCover(data, width, height);

    expect(result.fullBleed).toBe(true);
    expect(result.score).toBe(82);
  });

  it('does not mistake a transparent cut-out for a flat cover', () => {
    // Same shape as a 3D box, but the transparent background was saved to
    // JPEG as black. Without the alpha hint the flood fill sees a rectangle.
    const width = 96;
    const height = 96;
    const data = canvas(width, height, [0, 0, 0]);
    fillRect(data, width, 36, 12, 78, 84, [40, 80, 150]);

    const result = analyzeCover(data, width, height, 250_000, true);

    expect(result.transparent).toBe(true);
    expect(result.flat).toBe(false);
    expect(result.crop).toBeUndefined();
    expect(result.score).toBe(62);
  });

  it('detects alpha channels in PNG and WebP headers', () => {
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    png.set([0x49, 0x48, 0x44, 0x52], 12);
    png[25] = 6;
    expect(imageHasAlpha(png)).toBe(true);

    png[25] = 2;
    expect(imageHasAlpha(png)).toBe(false);

    const webp = new Uint8Array(32);
    webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0], 0);
    webp.set([0x57, 0x45, 0x42, 0x50], 8);
    webp.set([0x56, 0x50, 0x38, 0x58], 12);
    webp[20] = 0x10;
    expect(imageHasAlpha(webp)).toBe(true);

    webp[20] = 0;
    expect(imageHasAlpha(webp)).toBe(false);
  });

  it('returns a zero score for a blank image', () => {
    const result = analyzeCover(canvas(96, 96), 96, 96);
    expect(result.score).toBe(0);
  });
});
