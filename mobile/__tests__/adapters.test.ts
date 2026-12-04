jest.mock('../src/adapters/rpg', () => ({
  rpgAdapter: {
    id: 'rpg',
    label: 'RPG books',
    shortLabel: 'RPG',
    description: 'rpg',
    itemType: 'book',
    accepts: jest.fn(),
    resolve: jest.fn(),
    defaults: jest.fn(),
  },
}));

jest.mock('../src/adapters/tabletop', () => ({
  tabletopAdapter: {
    id: 'tabletop',
    label: 'Tabletop games',
    shortLabel: 'Tabletop',
    description: 'tabletop',
    itemType: 'boardgame',
    accepts: jest.fn(),
    resolve: jest.fn(),
    defaults: jest.fn(),
  },
}));

import type { NormalizedBarcode } from '../src/isbn';
import {
  ADAPTERS,
  adapterById,
  adapterSummary,
  defaultAdapterIds,
  itemTypeForBarcode,
  orderedAdapters,
  resolveWithAdapters,
} from '../src/adapters';
import { rpgAdapter } from '../src/adapters/rpg';
import { tabletopAdapter } from '../src/adapters/tabletop';
import type { AdapterItem } from '../src/adapters/types';

const rpg = jest.mocked(rpgAdapter);
const tabletop = jest.mocked(tabletopAdapter);

const isbn13: NormalizedBarcode = {
  raw: '9780306406157',
  digits: '9780306406157',
  kind: 'isbn13',
  isbn13: '9780306406157',
  isbn10: '0306406152',
  valid: true,
};

const upc: NormalizedBarcode = {
  raw: '012345678905',
  digits: '012345678905',
  kind: 'upc',
  valid: true,
};

const QUALITY_DESCRIPTION =
  'A complete adventure for four to six characters, with maps, monsters and setting detail.';

function book(overrides: Partial<AdapterItem> = {}): AdapterItem {
  return {
    barcode: isbn13.digits,
    isbn13: isbn13.isbn13,
    isbn10: isbn13.isbn10,
    title: 'A Book',
    creators: 'An Author',
    publisher: 'A Publisher',
    publishDate: '2020',
    description: QUALITY_DESCRIPTION,
    price: '19.99',
    coverUrl: 'https://example.com/cover.jpg',
    sourceUrl: 'https://example.com/book',
    sourceName: 'example.com',
    ...overrides,
  };
}

function game(overrides: Partial<AdapterItem> = {}): AdapterItem {
  return {
    barcode: upc.digits,
    upc: upc.digits,
    title: 'A Game',
    creators: '',
    publisher: 'A Publisher',
    publishDate: '2021',
    description: QUALITY_DESCRIPTION,
    price: '',
    coverUrl: 'https://example.com/game.jpg',
    sourceUrl: 'https://example.com/game',
    sourceName: 'example.com',
    players: '2-4',
    playTime: '60 min',
    ageGroup: '10+',
    ...overrides,
  };
}

function asBookProviders() {
  // The registry only ships one adapter per item type. Promote tabletop to a
  // book adapter so merge/precedence behavior between two providers is tested.
  (tabletop as { itemType: string }).itemType = 'book';
  tabletop.accepts.mockReturnValue(true);
}

function asGameProviders() {
  (rpg as { itemType: string }).itemType = 'boardgame';
  rpg.accepts.mockReturnValue(true);
}

beforeEach(() => {
  jest.clearAllMocks();
  (rpg as { itemType: string }).itemType = 'book';
  (tabletop as { itemType: string }).itemType = 'boardgame';
  rpg.accepts.mockImplementation((code) => Boolean(code.isbn13 || code.isbn10));
  tabletop.accepts.mockImplementation(
    (code) => code.kind === 'upc' || code.kind === 'ean13',
  );
  rpg.resolve.mockResolvedValue(book());
  tabletop.resolve.mockResolvedValue(game());
  rpg.defaults?.mockReturnValue({ tags: ['rpg'], group: 'RPG', notes: 'Source: rpg' });
  tabletop.defaults?.mockReturnValue({ tags: ['board game'], notes: 'Source: tabletop' });
});

afterEach(() => {
  (rpg as { itemType: string }).itemType = 'book';
  (tabletop as { itemType: string }).itemType = 'boardgame';
});

describe('adapter registry', () => {
  it('exposes both adapters', () => {
    expect(ADAPTERS.map((adapter) => adapter.id)).toEqual(['rpg', 'tabletop']);
  });

  it('finds adapters by id', () => {
    expect(adapterById('rpg')).toBe(rpg);
    expect(adapterById('tabletop')).toBe(tabletop);
    expect(adapterById('missing')).toBeUndefined();
  });

  it('orders, deduplicates and drops unknown ids', () => {
    expect(orderedAdapters(['tabletop', 'missing', 'rpg', 'tabletop'])).toEqual([
      tabletop,
      rpg,
    ]);
    expect(orderedAdapters([])).toEqual([]);
  });

  it('suggests a default adapter from the collection title', () => {
    expect(defaultAdapterIds('Board Games')).toEqual(['tabletop']);
    expect(defaultAdapterIds('My Tabletop Shelf')).toEqual(['tabletop']);
    expect(defaultAdapterIds('Boardgame night')).toEqual(['tabletop']);
    expect(defaultAdapterIds('RPG Test')).toEqual(['rpg']);
    expect(defaultAdapterIds('Games')).toEqual(['rpg']);
  });

  it('summarizes the enabled adapters', () => {
    expect(adapterSummary(['rpg', 'tabletop'])).toBe('RPG → Tabletop');
    expect(adapterSummary(['nope'])).toBe('None');
    expect(adapterSummary([])).toBe('None');
  });

  it('picks the item type of the first adapter that accepts the barcode', () => {
    expect(itemTypeForBarcode(['rpg', 'tabletop'], isbn13)).toBe('book');
    expect(itemTypeForBarcode(['rpg', 'tabletop'], upc)).toBe('boardgame');
    expect(itemTypeForBarcode([], upc)).toBe('book');
    expect(
      itemTypeForBarcode(['rpg'], { raw: '123', digits: '123', kind: 'unknown', valid: false }),
    ).toBe('book');
  });
});

describe('resolveWithAdapters', () => {
  it('returns null when no adapter is enabled or accepts the code', async () => {
    expect(await resolveWithAdapters([], isbn13, {})).toBeNull();
    expect(await resolveWithAdapters(['tabletop'], isbn13, {})).toBeNull();
    expect(rpg.resolve).not.toHaveBeenCalled();
  });

  it('returns null when every adapter misses or returns no title', async () => {
    rpg.resolve.mockResolvedValue(null);
    expect(await resolveWithAdapters(['rpg'], isbn13, {})).toBeNull();

    rpg.resolve.mockResolvedValue(book({ title: '' }));
    expect(await resolveWithAdapters(['rpg'], isbn13, {})).toBeNull();
  });

  it('uses the first usable adapter as the anchor and owns defaults', async () => {
    const outcome = await resolveWithAdapters(['rpg'], isbn13, {});

    expect(outcome?.item.title).toBe('A Book');
    expect(outcome?.adapter).toBe(rpg);
    expect(outcome?.defaults).toEqual({
      tags: ['rpg'],
      group: 'RPG',
      notes: 'Source: rpg',
    });
    expect(outcome?.contributors).toEqual(['example.com']);
  });

  it('skips later adapters of a different item type', async () => {
    rpg.resolve.mockResolvedValue(book({ description: '' }));
    tabletop.resolve.mockResolvedValue(game());

    const outcome = await resolveWithAdapters(['rpg', 'tabletop'], isbn13, {});

    // The anchor is RPG, so a tabletop adapter must not fill book fields.
    expect(outcome?.adapter).toBe(rpg);
    expect(outcome?.item.title).toBe('A Book');
    expect(tabletop.resolve).not.toHaveBeenCalled();
  });

  it('stops early once the anchor is complete enough', async () => {
    await resolveWithAdapters(['rpg', 'tabletop'], isbn13, {});
    expect(rpg.resolve).toHaveBeenCalledTimes(1);
    expect(tabletop.resolve).not.toHaveBeenCalled();
  });

  it('fills missing fields from later adapters of the same type', async () => {
    const anchor = book({
      creators: '',
      publisher: '',
      price: '',
      language: undefined,
      isbn13: undefined,
      isbn10: undefined,
    });
    const filler = book({
      creators: 'Filled Author',
      publisher: 'Filled Publisher',
      price: '9.99',
      language: 'spanish',
      isbn13: '9780000000002',
      isbn10: '0000000000',
    });
    rpg.resolve.mockResolvedValue(anchor);
    tabletop.resolve.mockResolvedValue(filler);
    asBookProviders();

    const outcome = await resolveWithAdapters(['rpg', 'tabletop'], isbn13, {});

    expect(outcome?.item).toMatchObject({
      creators: 'Filled Author',
      publisher: 'Filled Publisher',
      price: '9.99',
      language: 'spanish',
      isbn13: '9780000000002',
      isbn10: '0000000000',
    });
  });

  it('replaces a placeholder cover with a real one', async () => {
    rpg.resolve.mockResolvedValue(
      book({ coverUrl: 'https://shop.example.com/placeholder.jpg', creators: '', publisher: '' }),
    );
    asBookProviders();
    tabletop.resolve.mockResolvedValue(
      book({ coverUrl: 'https://shop.example.com/real-cover.jpg' }),
    );

    const outcome = await resolveWithAdapters(['rpg', 'tabletop'], isbn13, {});
    expect(outcome?.item.coverUrl).toBe('https://shop.example.com/real-cover.jpg');
  });

  it('keeps a good cover instead of overwriting it', async () => {
    rpg.resolve.mockResolvedValue(book({ coverUrl: 'https://a.example.com/cover.jpg' }));
    asBookProviders();
    tabletop.resolve.mockResolvedValue(book({ coverUrl: 'https://b.example.com/other.jpg' }));

    const outcome = await resolveWithAdapters(['rpg', 'tabletop'], isbn13, {});
    expect(outcome?.item.coverUrl).toBe('https://a.example.com/cover.jpg');
  });

  it('replaces a boilerplate description but keeps a real one', async () => {
    rpg.resolve.mockResolvedValue(
      book({ description: 'Añadir al carrito para comprar este libro hoy mismo.' }),
    );
    asBookProviders();
    tabletop.resolve.mockResolvedValue(
      book({ description: 'A genuinely useful description of the adventure and setting.' }),
    );

    let outcome = await resolveWithAdapters(['rpg', 'tabletop'], isbn13, {});
    expect(outcome?.item.description).toBe(
      'A genuinely useful description of the adventure and setting.',
    );

    jest.clearAllMocks();
    rpg.accepts.mockReturnValue(true);
    asBookProviders();
    rpg.resolve.mockResolvedValue(book({ description: QUALITY_DESCRIPTION }));
    tabletop.resolve.mockResolvedValue(book({ description: 'A different useful description of the game.' }));

    outcome = await resolveWithAdapters(['rpg', 'tabletop'], isbn13, {});
    expect(outcome?.item.description).toBe(QUALITY_DESCRIPTION);
  });

  it('replaces a missing description and fills board-game fields', async () => {
    asGameProviders();
    rpg.resolve.mockResolvedValue(game({ description: '', players: '', playTime: '', ageGroup: '' }));
    tabletop.resolve.mockResolvedValue(
      game({ players: '1-5', playTime: '30-60 min', ageGroup: '8+' }),
    );

    const outcome = await resolveWithAdapters(['rpg', 'tabletop'], upc, {});
    expect(outcome?.item).toMatchObject({
      description: QUALITY_DESCRIPTION,
      players: '1-5',
      playTime: '30-60 min',
      ageGroup: '8+',
    });
  });

  it('skips an adapter that throws and continues with the next one', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    rpg.resolve.mockRejectedValue(new Error('boom'));
    asBookProviders();
    tabletop.resolve.mockResolvedValue(book());

    const outcome = await resolveWithAdapters(['rpg', 'tabletop'], isbn13, {});

    expect(outcome?.item.title).toBe('A Book');
    expect(warn).toHaveBeenCalledWith('[adapter:rpg]', expect.any(Error));
    warn.mockRestore();
  });

  it('does not let a non-title result become the anchor', async () => {
    rpg.resolve.mockResolvedValue(book({ title: '' }));
    asBookProviders();
    tabletop.resolve.mockResolvedValue(book({ title: 'Anchored Later' }));

    const outcome = await resolveWithAdapters(['rpg', 'tabletop'], isbn13, {});
    expect(outcome?.item.title).toBe('Anchored Later');
  });

  it('records additional contributors in the notes', async () => {
    rpg.resolve.mockResolvedValue(
      book({ sourceName: 'openlibrary.org', creators: '', publisher: '' }),
    );
    asBookProviders();
    tabletop.resolve.mockResolvedValue(
      book({ sourceName: 'todostuslibros.com', creators: 'Author' }),
    );
    rpg.defaults?.mockReturnValue({ tags: ['rpg'], notes: 'Source: openlibrary.org' });

    const outcome = await resolveWithAdapters(['rpg', 'tabletop'], isbn13, {});

    expect(outcome?.contributors).toEqual(['openlibrary.org', 'todostuslibros.com']);
    expect(outcome?.defaults.notes).toBe(
      'Source: openlibrary.org · Also: todostuslibros.com',
    );
  });

  it('does not add an Also note when only one source contributed', async () => {
    const outcome = await resolveWithAdapters(['rpg'], isbn13, {});
    expect(outcome?.defaults.notes).toBe('Source: rpg');
  });

  it('falls back to empty defaults when the anchor has none', async () => {
    rpg.defaults?.mockReturnValue(undefined as never);
    const outcome = await resolveWithAdapters(['rpg'], isbn13, {});
    expect(outcome?.defaults).toEqual({ tags: [] });
  });
});
