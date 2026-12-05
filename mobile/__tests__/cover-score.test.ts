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

function flatImage() {
  const width = 96;
  const height = 96;
  const data = canvas(width, height);
  fillRect(data, width, 15, 5, 80, 90, [40, 80, 150]);
  return { width, height, data };
}

function bannerImage() {
  const width = 384;
  const height = 96;
  const data = canvas(width, height, [10, 10, 10]);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      data[offset] = (x * 7 + y * 3) % 255;
      data[offset + 1] = (x * 3 + y * 11) % 255;
      data[offset + 2] = (x * 13 + y * 5) % 255;
    }
  }
  return { width, height, data };
}

function boxImage() {
  const width = 96;
  const height = 96;
  const data = canvas(width, height);
  fillRect(data, width, 35, 10, 78, 86, [40, 80, 150]);
  for (let y = 15; y <= 90; y += 1) {
    const shift = Math.floor((y - 15) * 0.2);
    fillRect(data, width, 20 + shift, y, 35 + shift, y, [30, 60, 110]);
  }
  return { width, height, data };
}

var mockDecodedImages: { width: number; height: number; data: Uint8Array }[] = [];

jest.mock('jpeg-js', () => ({
  decode: jest.fn(() => mockDecodedImages.shift()),
}));

jest.mock('expo-file-system', () => {
  class File {
    uri: string;

    size = 250_000;

    constructor(_directory: unknown, name: string) {
      this.uri = `file:///cache/${name}`;
    }

    static downloadFileAsync = jest.fn(
      async (_url: string, destination: unknown) => destination as File,
    );

    bytes = jest.fn(async () => new Uint8Array([1, 2, 3]));
  }

  return { File, Paths: { cache: '/cache' } };
});

jest.mock('expo-image-manipulator', () => {
  const context: {
    crop: jest.Mock;
    renderAsync: jest.Mock;
  } = {
    crop: jest.fn(),
    renderAsync: jest.fn(),
  };
  context.crop.mockReturnValue(context);
  context.renderAsync.mockImplementation(async () => ({
    width: 96,
    height: 96,
    saveAsync: jest.fn(async () => ({ uri: 'file:///cache/rendered.jpg' })),
  }));

  return {
    ImageManipulator: { manipulate: jest.fn(() => context) },
    SaveFormat: { JPEG: 'jpeg' },
  };
});

import { File, type Directory } from 'expo-file-system';
import * as coverAnalysis from '../src/coverAnalysis';
import { chooseBestCover } from '../src/coverScore';
import type { CoverCandidate } from '../src/adapters/types';

const download = jest.mocked(File.downloadFileAsync);

function candidate(overrides: Partial<CoverCandidate> = {}): CoverCandidate {
  return {
    url: 'https://shop.example.com/cover.jpg',
    source: 'shop.example.com',
    position: 0,
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockDecodedImages = [];
  download.mockImplementation(
    async (_url: string, destination: File | Directory) => destination as File,
  );
});

describe('chooseBestCover', () => {
  it('crops a flat padded current cover', async () => {
    const current = candidate();
    mockDecodedImages = [flatImage()];

    const choice = await chooseBestCover([current], { defaultUrl: current.url });

    expect(choice?.cover).toMatchObject({
      uri: expect.stringContaining('rendered.jpg'),
      type: 'image/jpeg',
    });
    expect(choice?.analysis.crop).toBeDefined();
  });

  it('keeps the current cover when another candidate is not clearly better', async () => {
    const current = candidate();
    const alternative = candidate({ url: 'https://shop.example.com/other.jpg', position: 1 });
    mockDecodedImages = [boxImage(), boxImage()];

    expect(
      await chooseBestCover([current, alternative], { defaultUrl: current.url }),
    ).toBeNull();
  });

  it('replaces a 3D box with a flat cover', async () => {
    const current = candidate();
    const flat = candidate({ url: 'https://shop.example.com/flat.jpg', position: 1 });
    mockDecodedImages = [boxImage(), flatImage()];

    const choice = await chooseBestCover([current, flat], { defaultUrl: current.url });

    expect(choice?.url).toBe(flat.url);
    expect(choice?.cover).toBeDefined();
  });

  it('clears a banner instead of keeping it as the cover', async () => {
    const current = candidate();
    mockDecodedImages = [bannerImage()];

    const choice = await chooseBestCover([current], { defaultUrl: current.url });

    expect(choice).toMatchObject({ remove: true, url: '' });
  });

  it('clears a non-cover image that scores as junk', async () => {
    const current = candidate();
    const base = coverAnalysis.analyzeCover(flatImage().data, 96, 96);
    const analyze = jest.spyOn(coverAnalysis, 'analyzeCover');
    analyze.mockReturnValueOnce({ ...base, score: 20 });
    mockDecodedImages = [flatImage()];

    const choice = await chooseBestCover([current], { defaultUrl: current.url });

    expect(choice).toMatchObject({ remove: true, url: '' });
    analyze.mockRestore();
  });

  it('replaces a banner with a real flat cover', async () => {
    const current = candidate();
    const flat = candidate({ url: 'https://shop.example.com/flat.jpg', position: 1 });
    mockDecodedImages = [bannerImage(), flatImage()];

    const choice = await chooseBestCover([current, flat], { defaultUrl: current.url });

    expect(choice?.url).toBe(flat.url);
    expect(choice?.remove).toBeUndefined();
  });

  it('returns null when every download fails', async () => {
    download.mockRejectedValue(new Error('offline'));

    expect(await chooseBestCover([candidate()])).toBeNull();
  });

  it('returns null for an empty candidate list', async () => {
    expect(await chooseBestCover([])).toBeNull();
  });
});
