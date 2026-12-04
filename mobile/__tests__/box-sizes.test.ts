import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  boxKeysFor,
  boxSizeFromItem,
  clearBoxSizeCache,
  findBoxSize,
  formatBoxSize,
  formatBoxWeight,
  loadBoxSizes,
  rememberBoxSize,
  type BoxSize,
} from '../src/boxSizes';

const STORAGE_KEY = 'libib-helper:box-sizes:v1';

function box(overrides: Partial<BoxSize> = {}): BoxSize {
  return {
    lengthMm: 300,
    widthMm: 300,
    depthMm: 70,
    weightG: 1700,
    source: 'bgg-version',
    updatedAt: 1000,
    ...overrides,
  };
}

beforeEach(async () => {
  await AsyncStorage.clear();
  clearBoxSizeCache();
});

describe('boxKeysFor', () => {
  it('normalizes every identifier and removes duplicates', () => {
    expect(
      boxKeysFor({
        barcode: '5060453692998',
        upc: '506-045-369-2998',
        isbn13: '',
        isbn10: undefined,
      }),
    ).toEqual(['5060453692998']);
  });

  it('keeps different barcode forms and drops fragments', () => {
    expect(
      boxKeysFor({
        barcode: '1234',
        upc: '029877030712',
        isbn13: '9780306406157',
      }),
    ).toEqual(['029877030712', '9780306406157']);
  });
});

describe('boxSizeFromItem', () => {
  it('rounds complete adapter dimensions', () => {
    expect(
      boxSizeFromItem({
        boxLengthMm: 369.7,
        boxWidthMm: 299.6,
        boxDepthMm: 70.4,
        boxWeightG: 1700.8,
        boxVersionId: 456,
        boxSizeSource: 'bgg-version',
      }),
    ).toMatchObject({
      lengthMm: 370,
      widthMm: 300,
      depthMm: 70,
      weightG: 1701,
      versionId: 456,
      source: 'bgg-version',
    });
  });

  it('returns null when a dimension is missing or invalid', () => {
    expect(boxSizeFromItem({ boxLengthMm: 300, boxWidthMm: 300 })).toBeNull();
    expect(
      boxSizeFromItem({ boxLengthMm: 0, boxWidthMm: 300, boxDepthMm: 70 }),
    ).toBeNull();
  });
});

describe('box profile store', () => {
  it('saves and finds a profile by any identifier', async () => {
    await rememberBoxSize(['5060453692998', '5060453692998'], box());

    const map = await loadBoxSizes();
    expect(map['5060453692998']).toMatchObject({ lengthMm: 300, depthMm: 70 });
    expect(findBoxSize(map, { upc: '5060453692998' })).toMatchObject({
      depthMm: 70,
    });
    expect(findBoxSize(map, { barcode: '5060453692998' })).toBeDefined();
  });

  it('returns an empty map for malformed JSON', async () => {
    await AsyncStorage.setItem(STORAGE_KEY, '{not json');
    clearBoxSizeCache();

    expect(await loadBoxSizes()).toEqual({});
  });

  it('drops malformed entries while keeping valid ones', async () => {
    await AsyncStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        good: box(),
        missing: { lengthMm: 300 },
        negative: box({ depthMm: -1 }),
        badSource: { ...box(), source: 'guess' },
      }),
    );
    clearBoxSizeCache();

    const map = await loadBoxSizes();
    expect(Object.keys(map)).toEqual(['good']);
  });

  it('does nothing when there are no keys', async () => {
    await rememberBoxSize([], box());
    expect(await AsyncStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});

describe('formatting', () => {
  it('formats box dimensions', () => {
    expect(formatBoxSize(box())).toBe('300 × 300 × 70 mm');
    expect(formatBoxSize(undefined)).toBe('');
  });

  it('formats grams and kilograms', () => {
    expect(formatBoxWeight(box({ weightG: 500 }))).toBe('500 g');
    expect(formatBoxWeight(box({ weightG: 1701 }))).toBe('1.70 kg');
    expect(formatBoxWeight(box({ weightG: undefined }))).toBe('');
  });
});
