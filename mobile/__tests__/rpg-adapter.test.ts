jest.mock('../src/enrichment', () => ({
  resolveExternalBook: jest.fn(),
}));

import type { EnrichedBook } from '../src/enrichment';
import { resolveExternalBook as resolveExternalBookFn } from '../src/enrichment';
import { rpgAdapter } from '../src/adapters/rpg';
import type { AdapterItem } from '../src/adapters/types';
import type { NormalizedBarcode } from '../src/isbn';

const resolveExternalBook = jest.mocked(resolveExternalBookFn);

const isbn13: NormalizedBarcode = {
  raw: '9780306406157',
  digits: '9780306406157',
  kind: 'isbn13',
  isbn13: '9780306406157',
  isbn10: '0306406152',
  valid: true,
};

const isbn10Only: NormalizedBarcode = {
  raw: '0306406152',
  digits: '0306406152',
  kind: 'isbn10',
  isbn10: '0306406152',
  valid: true,
};

function enriched(overrides: Partial<EnrichedBook> = {}): EnrichedBook {
  return {
    title: 'A Book',
    creators: 'An Author',
    publisher: 'A Publisher',
    publishDate: '2020-01-01',
    description: 'A full description.',
    price: '19.99',
    coverUrl: 'https://example.com/cover.jpg',
    coverCandidates: [
      {
        url: 'https://example.com/cover.jpg',
        source: 'example.com',
        position: 0,
        prior: 3,
      },
    ],
    sourceUrl: 'https://example.com/book',
    sourceName: 'example.com',
    isbn13: '9780306406157',
    isbn10: '0306406152',
    language: 'spanish',
    ...overrides,
  };
}

describe('rpgAdapter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('exposes the expected identity', () => {
    expect(rpgAdapter).toMatchObject({
      id: 'rpg',
      itemType: 'book',
      shortLabel: 'RPG',
    });
  });

  it('accepts ISBN-13 and ISBN-10 barcodes only', () => {
    expect(rpgAdapter.accepts(isbn13)).toBe(true);
    expect(rpgAdapter.accepts(isbn10Only)).toBe(true);
    expect(
      rpgAdapter.accepts({ raw: '012345678905', digits: '012345678905', kind: 'upc', valid: true }),
    ).toBe(false);
    expect(
      rpgAdapter.accepts({
        raw: '4006381333931',
        digits: '4006381333931',
        kind: 'ean13',
        valid: true,
      }),
    ).toBe(false);
    expect(
      rpgAdapter.accepts({ raw: '123', digits: '123', kind: 'unknown', valid: false }),
    ).toBe(false);
  });

  it('returns null when the barcode has no ISBN', async () => {
    const outcome = await rpgAdapter.resolve(
      { raw: '123', digits: '123', kind: 'unknown', valid: false },
      {},
    );
    expect(outcome).toBeNull();
    expect(resolveExternalBook).not.toHaveBeenCalled();
  });

  it('converts an ISBN-10 to ISBN-13 before resolving', async () => {
    resolveExternalBook.mockResolvedValue(enriched());

    await rpgAdapter.resolve(isbn10Only, {});

    expect(resolveExternalBook).toHaveBeenCalledWith('9780306406157', {
      title: undefined,
    });
  });

  it('returns null when enrichment finds nothing', async () => {
    resolveExternalBook.mockResolvedValue(null);
    expect(await rpgAdapter.resolve(isbn13, {})).toBeNull();
  });

  it('maps an enriched book to a neutral adapter item', async () => {
    resolveExternalBook.mockResolvedValue(enriched());

    const item = await rpgAdapter.resolve(isbn13, {});

    expect(item).toEqual({
      barcode: '9780306406157',
      isbn13: '9780306406157',
      isbn10: '0306406152',
      title: 'A Book',
      creators: 'An Author',
      publisher: 'A Publisher',
      publishDate: '2020-01-01',
      description: 'A full description.',
      price: '19.99',
      coverUrl: 'https://example.com/cover.jpg',
      coverCandidates: [
        {
          url: 'https://example.com/cover.jpg',
          source: 'example.com',
          position: 0,
          prior: 3,
        },
      ],
      sourceUrl: 'https://example.com/book',
      sourceName: 'example.com',
      language: 'spanish',
    });
  });
});

describe('rpgAdapter.defaults', () => {
  const base: AdapterItem = {
    barcode: '9780306406157',
    isbn13: '9780306406157',
    title: 'A Book',
    creators: '',
    publisher: '',
    publishDate: '',
    description: '',
    price: '',
    sourceUrl: 'https://example.com/book',
    sourceName: 'example.com',
  };

  it('always adds the rpg tag and the source note', () => {
    expect(rpgAdapter.defaults?.(base)).toEqual({
      tags: ['rpg'],
      group: undefined,
      notes: 'Source: example.com',
    });
  });

  it('omits the note when the source has no name', () => {
    expect(rpgAdapter.defaults?.({ ...base, sourceName: '' })).toEqual({
      tags: ['rpg'],
      group: undefined,
      notes: undefined,
    });
  });

  it('recognizes Dungeons & Dragons titles', () => {
    expect(rpgAdapter.defaults?.({ ...base, title: 'Dungeons & Dragons Player Handbook' })).toMatchObject({
      tags: ['rpg', 'dungeons & dragons'],
      group: 'Dungeons & Dragons',
    });
    expect(rpgAdapter.defaults?.({ ...base, title: 'D&D Starter Set' })).toMatchObject({
      tags: ['rpg', 'dungeons & dragons'],
      group: 'Dungeons & Dragons',
    });
  });

  it('recognizes World of Warcraft titles', () => {
    expect(rpgAdapter.defaults?.({ ...base, title: 'World of Warcraft Roleplaying Game' })).toMatchObject({
      tags: ['rpg', 'world of warcraft'],
    });
  });

  it('recognizes alternate covers', () => {
    expect(rpgAdapter.defaults?.({ ...base, title: 'Alternate Cover Edition' })).toMatchObject({
      tags: ['rpg', 'alternate cover'],
    });
    expect(rpgAdapter.defaults?.({ ...base, title: 'Alt Cover Edition' })).toMatchObject({
      tags: ['rpg', 'alternate cover'],
    });
  });

  it('adds several tags when the title matches several rules', () => {
    expect(
      rpgAdapter.defaults?.({
        ...base,
        title: 'Dungeons & Dragons: World of Warcraft Alt Cover',
      })?.tags,
    ).toEqual(['rpg', 'dungeons & dragons', 'world of warcraft', 'alternate cover']);
  });
});
