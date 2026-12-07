import { clampCrop, moveCrop, resizeCrop } from '../src/shelves/coverCrop';

describe('clampCrop', () => {
  it('keeps a crop inside the image and above the minimum size', () => {
    const crop = clampCrop({ x: -0.5, y: 0.9, width: 0.2, height: 0.01 });
    expect(crop.x).toBe(0);
    expect(crop.y).toBeCloseTo(0.9);
    expect(crop.width).toBeCloseTo(0.2);
    expect(crop.height).toBeCloseTo(0.08);
  });
});

describe('moveCrop', () => {
  it('moves the rectangle without changing its size', () => {
    const crop = moveCrop({ x: 0.2, y: 0.2, width: 0.5, height: 0.4 }, 0.1, -0.1);
    expect(crop.x).toBeCloseTo(0.3);
    expect(crop.y).toBeCloseTo(0.1);
    expect(crop.width).toBeCloseTo(0.5);
    expect(crop.height).toBeCloseTo(0.4);
  });

  it('stops at the image edge', () => {
    const crop = moveCrop({ x: 0.6, y: 0.6, width: 0.3, height: 0.3 }, 0.5, 0.5);
    expect(crop.x).toBeCloseTo(0.7);
    expect(crop.y).toBeCloseTo(0.7);
    expect(crop.width).toBeCloseTo(0.3);
    expect(crop.height).toBeCloseTo(0.3);
  });
});

describe('resizeCrop', () => {
  const crop = { x: 0.2, y: 0.2, width: 0.5, height: 0.5 };

  it('drags the north-west corner while keeping the opposite corner', () => {
    const resized = resizeCrop(crop, 'nw', 0.1, 0.1);
    expect(resized.x).toBeCloseTo(0.3);
    expect(resized.y).toBeCloseTo(0.3);
    expect(resized.x + resized.width).toBeCloseTo(0.7);
    expect(resized.y + resized.height).toBeCloseTo(0.7);
  });

  it('drags the south-east corner', () => {
    const resized = resizeCrop(crop, 'se', 0.1, 0.1);
    expect(resized.x).toBeCloseTo(0.2);
    expect(resized.y).toBeCloseTo(0.2);
    expect(resized.x + resized.width).toBeCloseTo(0.8);
    expect(resized.y + resized.height).toBeCloseTo(0.8);
  });

  it('cannot invert or shrink below the minimum', () => {
    const resized = resizeCrop(crop, 'nw', 5, 5);
    expect(resized.width).toBeCloseTo(0.08);
    expect(resized.height).toBeCloseTo(0.08);
    expect(resized.x + resized.width).toBeCloseTo(0.7);
    expect(resized.y + resized.height).toBeCloseTo(0.7);
  });
});
