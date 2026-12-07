jest.mock('../src/adapters', () => ({
  defaultAdapterIds: jest.fn(() => ['rpg']),
  resolveWithAdapters: jest.fn(),
}));

jest.mock('../src/enrichment', () => ({
  clearEnrichmentCache: jest.fn(),
  resolveShopCoverCandidates: jest.fn(),
}));

import { defaultAdapterIds, resolveWithAdapters } from '../src/adapters';
import { resolveShopCoverCandidates } from '../src/enrichment';
import type { CollectionItem } from '../src/collection';
import { itemBarcode, itemCoverCandidates } from '../src/shelves/coverCandidates';

const mockResolve = jest.mocked(resolveWithAdapters);
const mockDefaults = jest.mocked(defaultAdapterIds);
const mockShopCovers = jest.mocked(resolveShopCoverCandidates);

function item(overrides: Partial<CollectionItem> = {}): CollectionItem {
  return {
    id: '1',
    joinId: 'join-1',
    title: 'Alpha',
    creators: '',
    publisher: '',
    language: '',
    year: '',
    tags: [],
    group: '',
    itemType: 'book',
    description: '',
    notes: '',
    isbn13: '',
    upc: '',
    players: '',
    playTime: '',
    ageGroup: '',
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockDefaults.mockReturnValue(['rpg']);
  mockResolve.mockResolvedValue(null);
  mockShopCovers.mockResolvedValue([]);
});

describe('itemBarcode', () => {
  it('reads a valid ISBN-13', () => {
    expect(itemBarcode(item({ isbn13: '9780306406157' }))).toMatchObject({
      kind: 'isbn13',
      digits: '9780306406157',
    });
  });

  it('falls back to a UPC when the ISBN is missing', () => {
    expect(itemBarcode(item({ upc: '012345678905' }))).toMatchObject({
      kind: 'upc',
      digits: '012345678905',
    });
  });

  it('ignores blank or unusable identifiers', () => {
    expect(itemBarcode(item({ isbn13: '  ', upc: 'not-a-code' }))).toBeNull();
  });
});

describe('itemCoverCandidates', () => {
  it('merges adapter candidates with the current cover', async () => {
    mockResolve.mockResolvedValue({
      item: {
        coverCandidates: [
          { url: 'https://shop.example.com/alt.jpg', source: 'shop.example.com', position: 0 },
        ],
      },
    } as never);

    const candidates = await itemCoverCandidates(
      item({ isbn13: '9780306406157', coverUrl: 'https://libib.example.com/now.jpg' }),
      { adapterIds: ['rpg'] },
    );

    expect(mockResolve).toHaveBeenCalledWith(
      ['rpg'],
      expect.objectContaining({ digits: '9780306406157' }),
      {},
      { title: 'Alpha' },
    );
    expect(candidates.map((candidate) => candidate.url)).toEqual(
      expect.arrayContaining([
        'https://shop.example.com/alt.jpg',
        'https://libib.example.com/now.jpg',
      ]),
    );
  });

  it('uses the collection default adapters when none are passed', async () => {
    await itemCoverCandidates(item({ isbn13: '9780306406157' }), {
      libraryTitle: 'RPG Shelf',
    });

    expect(mockDefaults).toHaveBeenCalledWith('RPG Shelf');
    expect(mockResolve).toHaveBeenCalledWith(['rpg'], expect.anything(), {}, {
      title: 'Alpha',
    });
  });

  it('finds shop covers for a publisher EAN that is not an ISBN', async () => {
    mockShopCovers.mockResolvedValue([
      {
        url: 'https://quinto-elemento.es/67664-large_default/vileborn.jpg',
        source: 'quinto-elemento.es',
        position: 0,
      },
    ]);

    const candidates = await itemCoverCandidates(
      item({
        isbn13: '',
        upc: '8436625615992',
        title: 'Vileborn - Libro básico',
        coverUrl: 'https://libib.example.com/now.jpg',
      }),
      { adapterIds: ['rpg'] },
    );

    expect(mockShopCovers).toHaveBeenCalledWith('8436625615992', 'Vileborn - Libro básico');
    expect(candidates.map((candidate) => candidate.url)).toEqual(
      expect.arrayContaining([
        'https://quinto-elemento.es/67664-large_default/vileborn.jpg',
        'https://libib.example.com/now.jpg',
      ]),
    );
  });

  it('keeps the current cover when a provider fails', async () => {
    mockResolve.mockRejectedValue(new Error('offline'));

    const candidates = await itemCoverCandidates(
      item({ isbn13: '9780306406157', coverUrl: 'https://libib.example.com/now.jpg' }),
      { adapterIds: ['rpg'] },
    );

    expect(candidates).toHaveLength(1);
    expect(candidates[0].url).toBe('https://libib.example.com/now.jpg');
  });

  it('does not call adapters when the item has no identifier', async () => {
    const candidates = await itemCoverCandidates(
      item({ coverUrl: 'https://libib.example.com/now.jpg' }),
    );

    expect(mockResolve).not.toHaveBeenCalled();
    expect(candidates.map((candidate) => candidate.url)).toEqual([
      'https://libib.example.com/now.jpg',
    ]);
  });
});
