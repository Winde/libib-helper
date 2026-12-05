export interface CoverCrop {
  /** Normalized to the image, 0..1. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CoverAnalysis {
  score: number;
  fullBleed: boolean;
  flat: boolean;
  /** The source has an alpha channel and transparent pixels were rendered black. */
  transparent: boolean;
  width: number;
  height: number;
  background: [number, number, number];
  bbox: { x: number; y: number; width: number; height: number };
  crop?: CoverCrop;
  fill: number;
  straight: number;
  cornerMin: number;
  aspect: number;
  margins: { left: number; right: number; top: number; bottom: number };
}

/**
 * True when the image file itself carries an alpha channel (PNG colour types
 * with alpha / tRNS, or an alpha WebP). ImageManipulator saves thumbnails as
 * JPEG, so transparent pixels become black and the silhouette analysis would
 * otherwise mistake a cut-out 3D box for a flat cover.
 */
export function imageHasAlpha(bytes: Uint8Array | Uint8ClampedArray): boolean {
  if (!bytes || bytes.length < 32) return false;

  // PNG signature; colour type lives in IHDR.
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const colorType = bytes[25];
    if (colorType === 4 || colorType === 6) return true;

    // Palette images can carry transparency in a tRNS chunk.
    let offset = 8;
    while (offset + 8 <= bytes.length) {
      const length =
        ((bytes[offset] << 24) |
          (bytes[offset + 1] << 16) |
          (bytes[offset + 2] << 8) |
          bytes[offset + 3]) >>>
        0;
      const type = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7],
      );
      if (type === 'tRNS') return true;
      if (type === 'IDAT' || type === 'IEND') break;
      const next = offset + 12 + length;
      if (next <= offset || next > bytes.length) break;
      offset = next;
    }
    return false;
  }

  // WebP (RIFF container).
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const fourcc = String.fromCharCode(
      bytes[12],
      bytes[13],
      bytes[14],
      bytes[15],
    );
    if (fourcc === 'VP8X') return (bytes[20] & 0x10) !== 0;
    if (fourcc === 'VP8L') {
      const bits =
        bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
      return ((bits >>> 28) & 1) === 1;
    }
  }

  return false;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function channelAt(data: Uint8Array | Uint8ClampedArray, offset: number): number {
  return data[offset] ?? 0;
}

function distance(
  data: Uint8Array | Uint8ClampedArray,
  offset: number,
  color: [number, number, number],
): number {
  const dr = channelAt(data, offset) - color[0];
  const dg = channelAt(data, offset + 1) - color[1];
  const db = channelAt(data, offset + 2) - color[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Measures how much of the image is a single rectangular cover rather than a
 * 3D box or a product shot. The input is a small RGBA bitmap (96x96 is
 * enough). Kept pure so the thresholds can be tested without a device.
 */
export function analyzeCover(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  fileBytes = 0,
  sourceHasAlpha = false,
): CoverAnalysis {
  const imageAspect = width / height;
  const fullBleed = (score?: number): CoverAnalysis => ({
    // Full-bleed art is fine, but a wide banner is not a cover. Board game
    // fronts are often landscape, so only clear banners are penalised here;
    // isBanner() in the scorer applies the final cut.
    score: score ?? (imageAspect < 0.45 || imageAspect > 1.8 ? 34 : 82),
    fullBleed: true,
    flat: false,
    transparent: false,
    width,
    height,
    background: [0, 0, 0],
    bbox: { x: 0, y: 0, width: 1, height: 1 },
    fill: 1,
    straight: 1,
    cornerMin: 1,
    aspect: imageAspect,
    margins: { left: 0, right: 0, top: 0, bottom: 0 },
  });
  const transparentCover = (): CoverAnalysis => ({
    // We cannot measure a silhouette with transparent pixels flattened to
    // black, but the image is clearly a real product asset. Rate it as a
    // plausible cover so it is kept, never as a flat cover so a proper front
    // cover still wins.
    score: imageAspect < 0.45 || imageAspect > 1.8 ? 30 : 62,
    fullBleed: false,
    flat: false,
    transparent: true,
    width,
    height,
    background: [0, 0, 0],
    bbox: { x: 0, y: 0, width: 1, height: 1 },
    fill: 1,
    straight: 1,
    cornerMin: 1,
    aspect: imageAspect,
    margins: { left: 0, right: 0, top: 0, bottom: 0 },
  });

  if (width < 8 || height < 8) {
    return fullBleed(0);
  }

  // A thin perimeter ring is the product-shot backdrop. Large corner patches
  // include the box itself when it nearly fills the frame (a 3D render on
  // white), which used to make the whole image look full bleed.
  const ring = 2;
  const cornerPixels: [number, number, number][] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x >= ring && x < width - ring && y >= ring && y < height - ring) continue;
      const offset = (y * width + x) * 4;
      cornerPixels.push([
        channelAt(data, offset),
        channelAt(data, offset + 1),
        channelAt(data, offset + 2),
      ]);
    }
  }

  const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];
  const background: [number, number, number] = [
    median(cornerPixels.map((pixel) => pixel[0])),
    median(cornerPixels.map((pixel) => pixel[1])),
    median(cornerPixels.map((pixel) => pixel[2])),
  ];
  const spread = cornerPixels
    .map((pixel) =>
      Math.hypot(
        pixel[0] - background[0],
        pixel[1] - background[1],
        pixel[2] - background[2],
      ),
    )
    .sort((a, b) => a - b);
  const backgroundLuma =
    (background[0] + background[1] + background[2]) / 3;

  // Transparent pixels were flattened to black by the JPEG thumbnail. There
  // is no usable backdrop to measure, so score it conservatively instead of
  // treating the black margin (or a semi-transparent shadow) as a crop box.
  if (sourceHasAlpha && backgroundLuma < 24) return transparentCover();

  const near = spread.filter((value) => value <= 26).length / spread.length;
  // Only a bright, mostly-uniform border is a product-shot backdrop. Dark or
  // busy borders belong to the artwork itself, so treat them as full bleed.
  if (near < 0.5 || backgroundLuma < 190) return fullBleed();

  const threshold = Math.max(
    22,
    spread[Math.floor(spread.length * 0.6)] * 2.5,
  );
  const backgroundMask = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      if (distance(data, offset, background) <= threshold) {
        backgroundMask[y * width + x] = 1;
      }
    }
  }

  // Remove isolated JPEG speckles from the background estimate.
  const denoised = backgroundMask.slice();
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let neighbors = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          neighbors += backgroundMask[ny * width + nx];
        }
      }
      const index = y * width + x;
      if (backgroundMask[index] && neighbors <= 2) denoised[index] = 0;
      else if (!backgroundMask[index] && neighbors >= 7) denoised[index] = 1;
    }
  }

  // Flood-fill the background from the border. Background trapped inside the
  // cover (white title lettering, for example) stays foreground.
  const exterior = new Uint8Array(width * height);
  const stack: number[] = [];
  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const index = y * width + x;
    if (exterior[index] || !denoised[index]) return;
    exterior[index] = 1;
    stack.push(index);
  };
  for (let x = 0; x < width; x += 1) {
    push(x, 0);
    push(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    push(0, y);
    push(width - 1, y);
  }
  while (stack.length) {
    const index = stack.pop() as number;
    const x = index % width;
    const y = Math.floor(index / width);
    push(x + 1, y);
    push(x - 1, y);
    push(x, y + 1);
    push(x, y - 1);
  }

  const solid = new Uint8Array(width * height);
  let exteriorCount = 0;
  let rawMinX = width;
  let rawMaxX = -1;
  let rawMinY = height;
  let rawMaxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (exterior[index]) {
        exteriorCount += 1;
        continue;
      }
      solid[index] = 1;
      if (x < rawMinX) rawMinX = x;
      if (x > rawMaxX) rawMaxX = x;
      if (y < rawMinY) rawMinY = y;
      if (y > rawMaxY) rawMaxY = y;
    }
  }

  if (rawMaxX < rawMinX || rawMaxY < rawMinY) {
    return fullBleed(0);
  }

  // A white cover whose only content is text can make the flood fill eat
  // almost the whole image. That is not a product shot: keep it full bleed.
  if (exteriorCount > width * height * 0.95) return fullBleed();

  // A few stray pixels (anti-aliasing, a shadow, a JPEG artifact) must not
  // define the crop box. Trim rows/columns that are less than 2% covered.
  const rawWidth = rawMaxX - rawMinX + 1;
  const rawHeight = rawMaxY - rawMinY + 1;
  const rowCounts = new Array<number>(rawHeight).fill(0);
  const colCounts = new Array<number>(rawWidth).fill(0);
  for (let y = rawMinY; y <= rawMaxY; y += 1) {
    for (let x = rawMinX; x <= rawMaxX; x += 1) {
      if (!solid[y * width + x]) continue;
      rowCounts[y - rawMinY] += 1;
      colCounts[x - rawMinX] += 1;
    }
  }

  const rowThreshold = Math.max(2, Math.floor(rawWidth * 0.02));
  const colThreshold = Math.max(2, Math.floor(rawHeight * 0.02));
  let minY = rawMinY;
  while (minY <= rawMaxY && rowCounts[minY - rawMinY] < rowThreshold) minY += 1;
  let maxY = rawMaxY;
  while (maxY >= minY && rowCounts[maxY - rawMinY] < rowThreshold) maxY -= 1;
  let minX = rawMinX;
  while (minX <= rawMaxX && colCounts[minX - rawMinX] < colThreshold) minX += 1;
  let maxX = rawMaxX;
  while (maxX >= minX && colCounts[maxX - rawMinX] < colThreshold) maxX -= 1;

  if (maxX < minX || maxY < minY) {
    return fullBleed(0);
  }

  const boxWidth = maxX - minX + 1;
  const boxHeight = maxY - minY + 1;
  const boxArea = boxWidth * boxHeight;
  let solidCount = 0;
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      solidCount += solid[y * width + x];
    }
  }
  const fill = solidCount / boxArea;

  const lefts: number[] = [];
  const rights: number[] = [];
  const tops: number[] = [];
  const bottoms: number[] = [];
  for (let y = minY; y <= maxY; y += 1) {
    let left = -1;
    let right = -1;
    for (let x = minX; x <= maxX; x += 1) {
      if (!solid[y * width + x]) continue;
      if (left < 0) left = x;
      right = x;
    }
    if (left >= 0) {
      lefts.push(left);
      rights.push(right);
    }
  }
  for (let x = minX; x <= maxX; x += 1) {
    let top = -1;
    let bottom = -1;
    for (let y = minY; y <= maxY; y += 1) {
      if (!solid[y * width + x]) continue;
      if (top < 0) top = y;
      bottom = y;
    }
    if (top >= 0) {
      tops.push(top);
      bottoms.push(bottom);
    }
  }

  const straightness = (values: number[]): number => {
    const sorted = [...values].sort((a, b) => a - b);
    const center = sorted[sorted.length >> 1];
    const tolerance = Math.max(1.5, 0.02 * width);
    return values.filter((value) => Math.abs(value - center) <= tolerance).length / values.length;
  };
  const straight =
    (straightness(lefts) +
      straightness(rights) +
      straightness(tops) +
      straightness(bottoms)) /
    4;

  const cornerWidth = Math.max(2, Math.floor(boxWidth * 0.12));
  const cornerHeight = Math.max(2, Math.floor(boxHeight * 0.12));
  const cornerFraction = (x0: number, y0: number, x1: number, y1: number) => {
    let count = 0;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        count += solid[y * width + x];
      }
    }
    return count / ((x1 - x0) * (y1 - y0));
  };
  const cornerMin = Math.min(
    cornerFraction(minX, minY, minX + cornerWidth, minY + cornerHeight),
    cornerFraction(maxX - cornerWidth + 1, minY, maxX + 1, minY + cornerHeight),
    cornerFraction(minX, maxY - cornerHeight + 1, minX + cornerWidth, maxY + 1),
    cornerFraction(maxX - cornerWidth + 1, maxY - cornerHeight + 1, maxX + 1, maxY + 1),
  );

  const bbox = {
    x: minX / width,
    y: minY / height,
    width: boxWidth / width,
    height: boxHeight / height,
  };
  const margins = {
    left: minX / width,
    right: (width - 1 - maxX) / width,
    top: minY / height,
    bottom: (height - 1 - maxY) / height,
  };
  const aspect = boxWidth / boxHeight;

  const flat = straight >= 0.93 && fill >= 0.9 && cornerMin >= 0.5;
  const shape = 0.45 * straight + 0.35 * fill + 0.2 * cornerMin;
  let score = shape * 100;
  if (aspect >= 0.58 && aspect <= 0.88) score += 4;
  if (margins.left + margins.right + margins.top + margins.bottom < 0.1) score += 4;
  if (flat) score += 6;
  if (straight < 0.88 || fill < 0.88 || cornerMin < 0.35) score -= 8;
  if (fileBytes > 0 && fileBytes < 20_000) score -= 8;
  score = clamp(score, 0, 110);

  let crop: CoverCrop | undefined;
  if (flat && (bbox.width < 0.98 || bbox.height < 0.98)) {
    // Crop inside the detected rectangle. The thumbnail's pixel grid can
    // overstate the box by a few source pixels, so a ~1% inset is what makes
    // the final cover actually flush instead of leaving a white hairline.
    const inset = 0.012;
    const x = clamp(bbox.x + inset, 0, 1);
    const y = clamp(bbox.y + inset, 0, 1);
    crop = {
      x,
      y,
      width: clamp(bbox.x + bbox.width - inset, 0, 1) - x,
      height: clamp(bbox.y + bbox.height - inset, 0, 1) - y,
    };
  }

  return {
    score,
    fullBleed: false,
    flat,
    transparent: false,
    width,
    height,
    background,
    bbox,
    crop,
    fill,
    straight,
    cornerMin,
    aspect,
    margins,
  };
}

