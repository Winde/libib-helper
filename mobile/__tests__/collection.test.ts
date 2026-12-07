import {
  buildShelves,
  chunkShelfItems,
  collectionStats,
  normalizeCollectionItems,
  primaryCreator,
  serverSortKey,
  titleSortKey,
} from '../src/collection';

describe('chunkShelfItems', () => {
  const items = normalizeCollectionItems(
    Array.from({ length: 8 }, (_, index) => ({
      id: String(index),
      title: `Title ${index}`,
    })),
  );

  it('starts a new row at a page boundary instead of backfilling the previous row', () => {
    expect(
      chunkShelfItems(items.slice(0, 5), 3).map((row) => row.map((item) => item.id)),
    ).toEqual([
      ['0', '1', '2'],
      ['3', '4'],
    ]);

    expect(
      chunkShelfItems(items, 3, new Set(['5'])).map((row) => row.map((item) => item.id)),
    ).toEqual([
      ['0', '1', '2'],
      ['3', '4'],
      ['5', '6', '7'],
    ]);
  });
});

describe('normalizeCollectionItems', () => {
  it('reads snake_case, camelCase, arrays and objects from the Libib payload', () => {
    const [book, game, plain] = normalizeCollectionItems([
      {
        id: 7,
        title: 'The <b>Hobbit</b> &amp; More',
        creators: 'J.R.R. Tolkien, Christopher Tolkien',
        publisher: 'Allen & Unwin',
        publish_date: '1937-09-21',
        tags: ['english', 'Classic'],
        image: 'https://covers.example.com/hobbit.jpg',
        item_type: 'book',
        created_at: '2024-01-02T10:00:00Z',
        ean_isbn13: '9780261102217',
      },
      {
        item_id: 'g1',
        title: 'Catan',
        creators: 'Klaus Teuber',
        publisher: { name: 'Kosmos' },
        language: 'de',
        tags: 'german, strategy',
        image: { url: '/image/catan.jpg' },
        itemType: 'boardgame',
        year: 1995,
      },
      {
        title: 'Unknown Cover',
        publisher: 'No Cover Press',
      },
    ]);

    expect(book).toMatchObject({
      id: '7',
      title: 'The Hobbit & More',
      creators: 'J.R.R. Tolkien, Christopher Tolkien',
      publisher: 'Allen & Unwin',
      language: 'english',
      year: '1937',
      tags: ['english', 'classic'],
      coverUrl: 'https://covers.example.com/hobbit.jpg',
      itemType: 'book',
      isbn13: '9780261102217',
    });
    expect(book.addedAt).toBe(Date.parse('2024-01-02T10:00:00Z'));

    expect(game).toMatchObject({
      id: 'g1',
      title: 'Catan',
      publisher: 'Kosmos',
      language: 'german',
      year: '1995',
      tags: ['german', 'strategy'],
      coverUrl: 'https://www.libib.com/image/catan.jpg',
      itemType: 'boardgame',
    });

    expect(plain.coverUrl).toBeUndefined();
    expect(plain.itemType).toBe('book');
  });

  it('unwraps JSON-encoded list fields from the Libib payload', () => {
    const [item] = normalizeCollectionItems([
      {
        id: 42,
        title: "Book of Storyteller's Secrets",
        creators: '["Deidre Brooks", "Ian Lemke"]',
        publisher: '["White Wolf Publishing Staff"]',
        group: '["Storyteller"]',
        tags: '["board game"]',
      },
    ]);

    expect(item.creators).toBe('Deidre Brooks, Ian Lemke');
    expect(item.publisher).toBe('White Wolf Publishing Staff');
    expect(item.group).toBe('Storyteller');
    expect(item.tags).toEqual(['board game']);
  });

  it('unwraps a nested item and infers a board game from game fields', () => {
    const [nested, game] = normalizeCollectionItems([
      { item: { id: 9, title: 'Nested Book' } },
      { id: 10, title: 'Game Night', players: '2-4', play_time: '45 min' },
    ]);

    expect(nested.title).toBe('Nested Book');
    expect(nested.itemType).toBe('book');
    expect(game.itemType).toBe('boardgame');
  });

  it('infers a language from a tag when no language field exists', () => {
    const [item] = normalizeCollectionItems([
      { id: 1, title: 'El Señor de los Anillos', tags: 'spanish, fantasy', item_type: 'book' },
    ]);
    expect(item.language).toBe('spanish');
  });

  it('drops entries without a title and duplicate ids', () => {
    const items = normalizeCollectionItems([
      { id: 1, title: 'One' },
      { id: 1, title: 'One again' },
      { id: 2, description: 'No title' },
      null,
    ]);
    expect(items.map((item) => item.title)).toEqual(['One']);
  });
});

describe('grouping and sorting', () => {
  const items = normalizeCollectionItems([
    {
      id: 1,
      title: 'The Hobbit',
      creators: 'J.R.R. Tolkien',
      publisher: 'Allen & Unwin',
      language: 'english',
      tags: 'english, classic',
      item_type: 'book',
      publish_date: '1937',
    },
    {
      id: 2,
      title: 'Catan',
      creators: 'Klaus Teuber',
      publisher: 'Kosmos',
      language: 'german',
      tags: 'german, strategy',
      item_type: 'boardgame',
      publish_date: '1995',
    },
    {
      id: 3,
      title: 'Dune',
      creators: 'Frank Herbert',
      tags: 'classic',
      item_type: 'book',
      publish_date: '1965',
    },
  ]);

  it('arranges titles into letter shelves and ignores leading articles', () => {
    expect(titleSortKey('The Hobbit')).toBe('Hobbit');
    const shelves = buildShelves(items, 'title');
    expect(shelves.map((shelf) => shelf.title)).toEqual(['A–C', 'D–F', 'G–I']);
    expect(shelves[2].items[0].title).toBe('The Hobbit');
  });

  it('groups by creator', () => {
    const shelves = buildShelves(items, 'creator');
    expect(shelves.map((shelf) => shelf.title)).toEqual([
      'Frank Herbert',
      'J.R.R. Tolkien',
      'Klaus Teuber',
    ]);
  });

  it('groups by year newest first when it has the whole collection', () => {
    const shelves = buildShelves(items, 'year');
    expect(shelves.map((shelf) => shelf.title)).toEqual(['1995', '1965', '1937']);
  });

  it('keeps the server order when lazy loading', () => {
    const byYear = normalizeCollectionItems([
      { id: 1, title: 'The Hobbit', year: '1937', creators: 'J.R.R. Tolkien' },
      { id: 2, title: 'Dune', year: '1965', creators: 'Frank Herbert' },
      { id: 3, title: 'Catan', year: '1995', creators: 'Klaus Teuber' },
    ]);
    expect(
      buildShelves(byYear, 'year', { preserveOrder: true }).map((shelf) => shelf.title),
    ).toEqual(['1937', '1965', '1995']);

    const byTitle = normalizeCollectionItems([
      { id: 3, title: 'Catan' },
      { id: 2, title: 'Dune' },
      { id: 1, title: 'The Hobbit' },
    ]);
    expect(
      buildShelves(byTitle, 'title', { preserveOrder: true }).map((shelf) => shelf.title),
    ).toEqual(['A–C', 'D–F', 'G–I']);

    const byCreator = normalizeCollectionItems([
      { id: 1, title: 'The Hobbit', creators: 'J.R.R. Tolkien' },
      { id: 2, title: 'Dune', creators: 'Frank Herbert' },
      { id: 3, title: 'Catan', creators: 'Klaus Teuber' },
    ]);
    expect(
      buildShelves(byCreator, 'creator', { preserveOrder: true }).map((shelf) => shelf.title),
    ).toEqual(['J.R.R. Tolkien', 'Frank Herbert', 'Klaus Teuber']);
  });

  it('starts a new shelf run when a group label reappears, so paging never grows an earlier shelf', () => {
    const interleaved = normalizeCollectionItems([
      { id: 1, title: 'Alpha' },
      { id: 2, title: 'Dune' },
      { id: 3, title: 'Aurora' },
    ]);
    const shelves = buildShelves(interleaved, 'title', { preserveOrder: true });

    expect(shelves).toHaveLength(3);
    expect(shelves.map((shelf) => shelf.items.map((item) => item.id))).toEqual([
      ['1'],
      ['2'],
      ['3'],
    ]);
    expect(new Set(shelves.map((shelf) => shelf.key)).size).toBe(3);
  });

  it('does not re-sort the recent shelf', () => {
    const ordered = normalizeCollectionItems([
      { id: 3, title: 'Newest', created_at: '2020-01-01' },
      { id: 1, title: 'Oldest', created_at: '2010-01-01' },
    ]);
    const shelves = buildShelves(ordered, 'recent', { preserveOrder: true });
    expect(shelves[0].items.map((item) => item.title)).toEqual(['Newest', 'Oldest']);
  });

  it('maps each UI sort to the server key', () => {
    expect(serverSortKey('title')).toBe('title_sort_key');
    expect(serverSortKey('creator')).toBe('creators_sort_key');
    expect(serverSortKey('recent')).toBe('added');
    expect(serverSortKey('year')).toBe('publish_date');
  });
});

describe('collectionStats', () => {
  it('counts distinct creators, publishers, languages and tags', () => {
    const items = normalizeCollectionItems([
      { id: 1, title: 'One', creators: 'A, B', publisher: 'P1', language: 'en', tags: 'a, b' },
      { id: 2, title: 'Two', creators: 'A', publisher: 'P1', language: 'fr', tags: 'b, c' },
      { id: 3, title: 'Three', publisher: 'P2' },
    ]);

    expect(collectionStats(items)).toEqual({
      items: 3,
      creators: 1,
      publishers: 2,
      languages: 2,
      tags: 3,
    });
    expect(primaryCreator('A, B')).toBe('A');
  });
});
