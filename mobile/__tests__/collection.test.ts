import {
  buildShelves,
  collectionStats,
  normalizeCollectionItems,
  primaryCreator,
  titleSortKey,
} from '../src/collection';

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

  it('groups by publisher and puts unknown publishers last', () => {
    const shelves = buildShelves(items, 'publisher');
    expect(shelves.map((shelf) => shelf.title)).toEqual([
      'Allen & Unwin',
      'Kosmos',
      'Unknown publisher',
    ]);
  });

  it('groups by language with readable labels', () => {
    const shelves = buildShelves(items, 'language');
    expect(shelves.map((shelf) => shelf.title)).toEqual([
      'English',
      'German',
      'Unknown language',
    ]);
  });

  it('groups by year newest first', () => {
    const shelves = buildShelves(items, 'year');
    expect(shelves.map((shelf) => shelf.title)).toEqual(['1995', '1965', '1937']);
  });

  it('files an item under every tag, with untagged items last', () => {
    const [untagged] = normalizeCollectionItems([{ id: 4, title: 'Loose Leaf' }]);
    const shelves = buildShelves([...items, untagged], 'tag');
    const classic = shelves.find((shelf) => shelf.title === 'classic');
    expect(classic?.items.map((item) => item.title)).toEqual(['Dune', 'The Hobbit']);
    expect(shelves.at(-1)?.title).toBe('Untagged');
  });

  it('groups by item type', () => {
    const shelves = buildShelves(items, 'type');
    expect(shelves.map((shelf) => shelf.title)).toEqual(['Books', 'Games']);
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
