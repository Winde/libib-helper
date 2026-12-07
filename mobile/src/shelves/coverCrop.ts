import type { CoverCrop } from '../coverAnalysis';

export type CropHandle = 'nw' | 'ne' | 'sw' | 'se' | 'move';

export const MIN_CROP_SIZE = 0.08;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function clampCrop(crop: CoverCrop, minSize = MIN_CROP_SIZE): CoverCrop {
  const width = Math.min(1, Math.max(minSize, crop.width));
  const height = Math.min(1, Math.max(minSize, crop.height));
  return {
    x: Math.min(1 - width, Math.max(0, crop.x)),
    y: Math.min(1 - height, Math.max(0, crop.y)),
    width,
    height,
  };
}

/** Moves the whole crop rectangle, keeping its size and staying in the image. */
export function moveCrop(
  crop: CoverCrop,
  dx: number,
  dy: number,
  minSize = MIN_CROP_SIZE,
): CoverCrop {
  const base = clampCrop(crop, minSize);
  return clampCrop(
    {
      ...base,
      x: base.x + dx,
      y: base.y + dy,
    },
    minSize,
  );
}

/**
 * Drags one corner. The opposite corner stays put, and the rectangle cannot
 * invert or become smaller than `minSize`.
 */
export function resizeCrop(
  crop: CoverCrop,
  handle: Exclude<CropHandle, 'move'>,
  dx: number,
  dy: number,
  minSize = MIN_CROP_SIZE,
): CoverCrop {
  const base = clampCrop(crop, minSize);
  let left = base.x;
  let top = base.y;
  let right = base.x + base.width;
  let bottom = base.y + base.height;

  if (handle === 'nw' || handle === 'sw') left = clamp01(left + dx);
  if (handle === 'ne' || handle === 'se') right = clamp01(right + dx);
  if (handle === 'nw' || handle === 'ne') top = clamp01(top + dy);
  if (handle === 'sw' || handle === 'se') bottom = clamp01(bottom + dy);

  if (right - left < minSize) {
    if (handle === 'nw' || handle === 'sw') left = right - minSize;
    else right = left + minSize;
  }
  if (bottom - top < minSize) {
    if (handle === 'nw' || handle === 'ne') top = bottom - minSize;
    else bottom = top + minSize;
  }

  left = clamp01(left);
  top = clamp01(top);
  right = clamp01(right);
  bottom = clamp01(bottom);
  if (right - left < minSize) left = Math.max(0, right - minSize);
  if (right - left < minSize) right = Math.min(1, left + minSize);
  if (bottom - top < minSize) top = Math.max(0, bottom - minSize);
  if (bottom - top < minSize) bottom = Math.min(1, top + minSize);

  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  };
}
