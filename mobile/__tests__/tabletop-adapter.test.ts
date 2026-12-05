jest.mock('../src/adapters/web', () => {
  const actual = jest.requireActual('../src/adapters/web');
  return {
    ...actual,
    fetchJson: jest.fn(),
    fetchText: jest.fn(),
    searchWeb: jest.fn(),
    extractPage: jest.fn(),
  };
});

import type { NormalizedBarcode } from '../src/isbn';
import { tabletopAdapter } from '../src/adapters/tabletop';
import type { AdapterItem } from '../src/adapters/types';
import {
  extractPage,
  fetchJson,
  fetchText,
  searchWeb,
  type ExtractedPage,
  type SearchResult,
} from '../src/adapters/web';

const mockFetchJson = jest.mocked(fetchJson);
const mockFetchText = jest.mocked(fetchText);
const mockSearchWeb = jest.mocked(searchWeb);
const mockExtractPage = jest.mocked(extractPage);

let upc: NormalizedBarcode = {
  raw: '029877030712',
  digits: '029877030712',
  kind: 'upc',
  valid: true,
};
let upcCounter = 0;

function freshUpc(): NormalizedBarcode {
  upcCounter += 1;
  const digits = String(200000000000 + upcCounter);
  return { raw: digits, digits, kind: 'upc', valid: true };
}

const ean13: NormalizedBarcode = {
  raw: '8436017222593',
  digits: '8436017222593',
  kind: 'ean13',
  valid: true,
};

function emptyPage(overrides: Partial<ExtractedPage> = {}): ExtractedPage {
  return {
    title: '',
    description: '',
    image: undefined,
    price: '',
    brand: '',
    publisher: '',
    creators: '',
    published: '',
    language: '',
    ...overrides,
  };
}

function searchResult(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    url: 'https://shop.example.com/game',
    title: 'A Game',
    snippet: 'A game snippet',
    host: 'shop.example.com',
    score: 100,
    ...overrides,
  };
}

function gameUpcPayload(overrides: Record<string, unknown> = {}) {
  return {
    upc: upc.digits,
    name: 'A Game',
    searched_for: 'A Game',
    bgg_info_status: 'verified',
    bgg_info: [
      {
        id: 123,
        name: 'A Game',
        published: 2020,
        thumbnail_url: 'https://cdn.example.com/thumb.jpg',
        image_url: 'https://cdn.example.com/cover.jpg',
        page_url: 'https://boardgamegeek.com/boardgame/123',
        confidence: 95,
        version_status: 'verified',
        versions: [{ language: 'spa' }],
      },
    ],
    ...overrides,
  };
}

function goUpcHtml({
  title = 'A Game',
  brand = 'Brand Co',
  category = 'Games',
  description = 'A description from Go-UPC that is long enough to be useful.',
  image = 'https://go-upc.com/cover.jpg',
}: Partial<Record<'title' | 'brand' | 'category' | 'description' | 'image', string>> = {}) {
  return `
    <h1 class="product-name">${title}</h1>
    <figure class="product-image"><img src="${image}" /></figure>
    <td class="metadata-label">Brand</td><td>${brand}</td>
    <td class="metadata-label">Category</td><td>${category}</td>
    <h2>Description</h2><span>${description}</span>
  `;
}

function bggXml() {
  return `
    <item id="123">
      <name type="primary" value="BGG Game" />
      <link type="boardgamedesigner" value="Designer One" />
      <link type="boardgamedesigner" value="Designer Two" />
      <link type="boardgamepublisher" value="BGG Publisher" />
      <minplayers value="2" />
      <maxplayers value="4" />
      <minplaytime value="30" />
      <maxplaytime value="60" />
      <minage value="10" />
      <yearpublished value="2020" />
      <description>A description from BoardGameGeek.</description>
      <image>https://bgg.example.com/cover.jpg</image>
    </item>
  `;
}

function bggVersionXml() {
  return `
    <item id="123">
      <name type="primary" value="BGG Game" />
      <link type="boardgamedesigner" value="Designer One" />
      <link type="boardgamepublisher" value="BGG Publisher" />
      <minplayers value="2" />
      <maxplayers value="4" />
      <minplaytime value="30" />
      <maxplaytime value="60" />
      <minage value="10" />
      <yearpublished value="2020" />
      <description>A description from BoardGameGeek.</description>
      <image>https://bgg.example.com/cover.jpg</image>
      <versions>
        <item type="boardgameversion" id="456">
          <name type="primary" value="English edition" />
          <yearpublished value="2013" />
          <link type="language" value="English" />
          <link type="boardgamepublisher" value="BGG Publisher" />
          <image>https://bgg.example.com/english-edition.jpg</image>
          <thumbnail>https://bgg.example.com/english-edition-thumb.jpg</thumbnail>
          <width value="11.811" />
          <length value="14.57" />
          <depth value="2.76" />
          <weight value="3.75" />
        </item>
        <item type="boardgameversion" id="789">
          <name type="primary" value="German edition" />
          <yearpublished value="2014" />
          <link type="language" value="German" />
          <image>https://bgg.example.com/german-edition.jpg</image>
          <width value="11.7" />
          <length value="11.7" />
          <depth value="2.8" />
        </item>
      </versions>
    </item>
  `;
}

function routeText(options: { goUpc?: string; bgg?: string; retailer?: string } = {}) {
  mockFetchText.mockImplementation(async (url: string) => {
    if (url.includes('go-upc.com')) return options.goUpc ?? '<html></html>';
    if (url.includes('boardgamegeek.com/xmlapi2')) return options.bgg ?? '<html></html>';
    return options.retailer ?? '<html></html>';
  });
}

function routeJson(gameUpc: unknown = null) {
  mockFetchJson.mockImplementation(async (url: string) =>
    url.includes('api.gameupc.com') ? gameUpc : null,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  // Go-UPC caches successful lookups by barcode for the module lifetime, so
  // every resolve test gets its own barcode.
  upc = freshUpc();
  routeJson(null);
  routeText();
  mockSearchWeb.mockResolvedValue([]);
  mockExtractPage.mockReturnValue(emptyPage());
  mockFetchText.mockClear();
});

describe('tabletopAdapter identity', () => {
  it('accepts UPC-A and non-ISBN EAN-13 only', () => {
    expect(tabletopAdapter).toMatchObject({
      id: 'tabletop',
      itemType: 'boardgame',
      shortLabel: 'Tabletop',
    });
    expect(tabletopAdapter.accepts(upc)).toBe(true);
    expect(tabletopAdapter.accepts(ean13)).toBe(true);
    expect(
      tabletopAdapter.accepts({
        raw: '9780306406157',
        digits: '9780306406157',
        kind: 'isbn13',
        isbn13: '9780306406157',
        valid: true,
      }),
    ).toBe(false);
    expect(
      tabletopAdapter.accepts({ raw: '0306406152', digits: '0306406152', kind: 'isbn10', valid: true }),
    ).toBe(false);
    expect(
      tabletopAdapter.accepts({ raw: '1', digits: '1', kind: 'unknown', valid: false }),
    ).toBe(false);
  });
});

describe('tabletopAdapter.defaults', () => {
  const base: AdapterItem = {
    barcode: upc.digits,
    title: 'A Game',
    creators: '',
    publisher: '',
    publishDate: '',
    description: '',
    price: '',
    sourceUrl: 'https://example.com/game',
    sourceName: 'example.com',
  };

  it('tags games and records the source', () => {
    expect(tabletopAdapter.defaults?.(base)).toEqual({
      tags: ['board game'],
      notes: 'Source: https://example.com/game',
    });
  });

  it('includes the source caveat on its own line', () => {
    expect(
      tabletopAdapter.defaults?.({
        ...base,
        sourceNote: 'Check the version.',
      }),
    ).toEqual({
      tags: ['board game'],
      notes: 'Source: https://example.com/game\nCheck the version.',
    });
  });

  it('omits notes when there is no source information', () => {
    expect(
      tabletopAdapter.defaults?.({ ...base, sourceUrl: '', sourceNote: undefined }),
    ).toEqual({ tags: ['board game'], notes: undefined });
  });
});

describe('resolveGame', () => {
  it('accepts a verified GameUPC match with the version language', async () => {
    routeJson(gameUpcPayload());

    const item = await tabletopAdapter.resolve(upc, {});

    expect(item).toMatchObject({
      barcode: upc.digits,
      upc: upc.digits,
      title: 'A Game',
      publishDate: '2020',
      coverUrl: 'https://cdn.example.com/cover.jpg',
      sourceUrl: 'https://boardgamegeek.com/boardgame/123',
      sourceName: 'boardgamegeek.com',
      language: 'spanish',
      sourceNote: undefined,
    });
  });

  it('trusts a high-confidence suggestion and warns about it', async () => {
    routeJson(
      gameUpcPayload({
        bgg_info_status: 'suggested',
        bgg_info: [
          {
            ...gameUpcPayload().bgg_info[0],
            confidence: 93,
            version_status: 'suggested',
          },
        ],
      }),
    );

    const item = await tabletopAdapter.resolve(upc, {});

    expect(item?.sourceNote).toContain('93% confidence');
    expect(item?.language).toBeUndefined();
  });

  it('rejects a low-confidence GameUPC guess when nothing else matches', async () => {
    routeJson(
      gameUpcPayload({
        bgg_info_status: 'suggested',
        bgg_info: [
          {
            ...gameUpcPayload().bgg_info[0],
            confidence: 47,
            version_status: 'suggested',
          },
        ],
      }),
    );

    expect(await tabletopAdapter.resolve(upc, {})).toBeNull();
  });

  it('trusts a clear-leading GameUPC candidate below 80% confidence', async () => {
    routeJson({
      upc: upc.digits,
      name: 'Vampire: The Masquerade – CHAPTERS: Exclusive Miniatures',
      searched_for: 'Vampire: The Masquerade – CHAPTERS: Exclusive Miniatures',
      bgg_info_status: 'choose_from_bgg_info_or_search',
      bgg_info: [
        {
          id: 392009,
          name: 'Vampire: The Masquerade – CHAPTERS: Exclusive Miniatures',
          published: '2023',
          thumbnail_url: 'https://gameupc.com/assets/img/blank_box_thumb.jpg',
          image_url: 'https://gameupc.com/assets/img/blank_box.jpg',
          page_url: 'https://boardgamegeek.com/boardgame/392009',
          confidence: 66,
          version_status: 'verified',
          versions: [{ version_id: 667025, language: 'English', confidence: 99 }],
        },
        {
          id: 242237,
          name: 'Unstable Unicorns: Kickstarter Exclusive Cards',
          confidence: 17,
          version_status: 'verified',
          versions: [],
        },
        {
          id: 165687,
          name: 'Super Tooth: Kickstarter Exclusive Cards',
          confidence: 10,
          version_status: 'verified',
          versions: [],
        },
      ],
    });

    const item = await tabletopAdapter.resolve(upc, {});

    expect(item).toMatchObject({
      title: 'Vampire: The Masquerade – CHAPTERS: Exclusive Miniatures',
      publishDate: '2023',
      sourceUrl: 'https://boardgamegeek.com/boardgame/392009',
    });
    expect(item?.sourceNote).toContain('66% confidence');
    // GameUPC's grey placeholder box must not become the cover.
    expect(item?.coverUrl).toBeUndefined();
    expect(item?.coverCandidates ?? []).toHaveLength(0);
  });

  it('rejects a GameUPC candidate that is not clearly ahead of the runner-up', async () => {
    routeJson(
      gameUpcPayload({
        bgg_info_status: 'choose_from_bgg_info_or_search',
        bgg_info: [
          {
            ...gameUpcPayload().bgg_info[0],
            confidence: 66,
          },
          {
            ...gameUpcPayload().bgg_info[0],
            id: 456,
            name: 'Another Game',
            confidence: 40,
          },
        ],
      }),
    );

    expect(await tabletopAdapter.resolve(upc, {})).toBeNull();
  });

  it('prefers a direct Go-UPC record over a low-confidence GameUPC guess', async () => {
    routeJson(
      gameUpcPayload({
        bgg_info_status: 'suggested',
        bgg_info: [
          {
            ...gameUpcPayload().bgg_info[0],
            name: 'Warhammer Quest',
            confidence: 47,
            version_status: 'suggested',
          },
        ],
      }),
    );
    routeText({
      goUpc: goUpcHtml({ title: 'Brand Co Quest', brand: 'Brand Co' }),
    });

    const item = await tabletopAdapter.resolve(upc, {});

    expect(item).toMatchObject({
      title: 'Quest',
      publisher: 'Brand Co',
      sourceName: 'go-upc.com',
      description: expect.stringContaining('Go-UPC'),
    });
  });

  it('turns a Go-UPC title into a clean game title', async () => {
    routeText({
      goUpc: goUpcHtml({
        title: 'Devir Catan - Juego de Mesa',
        brand: 'Devir',
      }),
    });

    const item = await tabletopAdapter.resolve(upc, {});
    expect(item?.title).toBe('Catan');
  });

  it('rejects Go-UPC pages for other media', async () => {
    routeText({
      goUpc: goUpcHtml({
        title: 'Some Novel',
        category: 'Books',
        description: 'A kindle paperback edition of a thriller.',
      }),
    });
    mockSearchWeb.mockResolvedValue([]);

    expect(await tabletopAdapter.resolve(upc, {})).toBeNull();
  });

  it('falls back to a retailer page when both UPC services miss', async () => {
    mockSearchWeb.mockResolvedValue([searchResult()]);
    mockExtractPage.mockReturnValue(
      emptyPage({
        title: 'A Game',
        description: 'A full retailer description of the game.',
        image: 'https://shop.example.com/cover.jpg',
        brand: 'Retail Brand',
        price: '39.99',
        published: '2022-03-04',
        language: 'spanish',
      }),
    );

    const item = await tabletopAdapter.resolve(upc, {});

    expect(mockSearchWeb).toHaveBeenCalledWith(upc.digits, expect.any(Array));
    expect(item).toMatchObject({
      title: 'A Game',
      publisher: 'Retail Brand',
      coverUrl: 'https://shop.example.com/cover.jpg',
      price: '39.99',
      publishDate: '2022-03-04',
      language: 'spanish',
      sourceName: 'shop.example.com',
    });
  });

  it('ignores search results that are not preferred shops', async () => {
    mockSearchWeb.mockResolvedValue([searchResult({ score: 0 })]);

    expect(await tabletopAdapter.resolve(upc, {})).toBeNull();
    expect(mockExtractPage).not.toHaveBeenCalled();
  });

  it('skips retail pages for other media and pages without content', async () => {
    mockSearchWeb.mockResolvedValue([searchResult(), searchResult({ url: 'https://shop.example.com/two' })]);
    mockExtractPage
      .mockReturnValueOnce(
        emptyPage({ title: 'A Game', description: 'A kindle paperback thriller.' }),
      )
      .mockReturnValueOnce(emptyPage());

    expect(await tabletopAdapter.resolve(upc, {})).toBeNull();
  });

  it('fills gaps from a second provider of the same title', async () => {
    routeJson(gameUpcPayload());
    mockSearchWeb.mockResolvedValue([searchResult({ url: 'https://shop.example.com/game' })]);
    mockExtractPage.mockReturnValue(
      emptyPage({
        title: 'A Game',
        description: 'This is a long enough retailer description of the game.',
        publisher: 'Retail Publisher',
        image: 'https://shop.example.com/cover.jpg',
        language: 'spanish',
      }),
    );
    mockFetchText.mockImplementation(async (url: string) => {
      if (url.includes('go-upc.com')) return '<html></html>';
      if (url.includes('boardgamegeek.com/xmlapi2')) return '<html></html>';
      return `<html>${upc.digits}</html>`;
    });

    const item = await tabletopAdapter.resolve(upc, {});

    expect(item).toMatchObject({
      title: 'A Game',
      description: expect.stringContaining('retailer description'),
      publisher: 'Retail Publisher',
      language: 'spanish',
    });
  });

  it('keeps the Devir front cover and drops its back/components/banner', async () => {
    const code = freshUpc();
    routeJson(
      gameUpcPayload({
        bgg_info_status: 'choose_from_bgg_info_or_search',
        bgg_info: [
          {
            ...gameUpcPayload().bgg_info[0],
            name: 'Warhammer Quest',
            confidence: 47,
            version_status: 'suggested',
          },
        ],
      }),
    );
    mockSearchWeb.mockResolvedValue([
      searchResult({
        url: 'https://deviramericas.com/product/quest/',
        host: 'deviramericas.com',
      }),
    ]);
    mockExtractPage.mockReturnValue(
      emptyPage({
        title: 'Quest',
        description: 'A full retailer description of the game.',
        publisher: 'Devir',
        image:
          'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-components1.jpg',
        images: [
          'https://deviramericas.com/wp-content/uploads/dva-og/p-40497.jpg',
          'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-components1.jpg',
          'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-frontflat.jpg',
          'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-backflat.jpg',
        ],
        language: 'spanish',
      }),
    );
    mockFetchText.mockImplementation(async (url: string) => {
      if (url.includes('go-upc.com')) {
        return goUpcHtml({
          title: 'Devir Quest - Juego De Mesa',
          image: 'https://go-upc.com/3d.jpg',
        });
      }
      if (url.includes('boardgamegeek.com/xmlapi2')) return '<html></html>';
      return `<html>${code.digits}</html>`;
    });

    const item = await tabletopAdapter.resolve(code, {});
    const urls = (item?.coverCandidates ?? []).map((candidate) => candidate.url);

    expect(item?.coverUrl).toContain('frontflat.jpg');
    expect(urls).toContain(
      'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-frontflat.jpg',
    );
    expect(urls).not.toContain(
      'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-backflat.jpg',
    );
    expect(urls).not.toContain(
      'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-components1.jpg',
    );
    // GameUPC matched Warhammer Quest at 47%; its image must not enter the pool.
    expect(urls).not.toContain('https://cdn.example.com/cover.jpg');
  });

  it('finds the Devir frontflat directly when search does not return Devir', async () => {
    const code = freshUpc();
    routeJson(
      gameUpcPayload({
        bgg_info_status: 'choose_from_bgg_info_or_search',
        bgg_info: [
          {
            ...gameUpcPayload().bgg_info[0],
            name: 'Warhammer Quest',
            confidence: 47,
            version_status: 'suggested',
          },
        ],
      }),
    );
    mockSearchWeb.mockResolvedValue([]);
    mockExtractPage.mockReturnValue(
      emptyPage({
        title: 'Quest',
        description: 'A full publisher description of the game.',
        publisher: 'Devir',
        image:
          'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-components1.jpg',
        images: [
          'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-components1.jpg',
          'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-frontflat.jpg',
          'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-backflat.jpg',
        ],
        language: 'spanish',
      }),
    );
    mockFetchText.mockImplementation(async (url: string) => {
      if (url.includes('go-upc.com')) {
        return goUpcHtml({
          title: 'Devir Quest - Juego De Mesa',
          brand: 'Devir',
          image: 'https://go-upc.com/3d.jpg',
        });
      }
      if (url.includes('boardgamegeek.com/xmlapi2')) return '<html></html>';
      if (url.includes('?s=')) {
        return '<a href="https://deviramericas.com/product/quest/">Quest</a>';
      }
      if (url.includes('/product/quest/')) return `<html>${code.digits}</html>`;
      return '<html></html>';
    });

    const item = await tabletopAdapter.resolve(code, {});

    expect(item?.coverUrl).toContain('frontflat.jpg');
    expect(item?.coverCandidates?.map((candidate) => candidate.url)).toContain(
      'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-frontflat.jpg',
    );
  });

  it('does not collect images from a retailer page about another game', async () => {
    const code = freshUpc();
    routeJson(
      gameUpcPayload({
        bgg_info_status: 'choose_from_bgg_info_or_search',
        bgg_info: [
          {
            ...gameUpcPayload().bgg_info[0],
            name: 'Warhammer Quest',
            confidence: 47,
            version_status: 'suggested',
          },
        ],
      }),
    );
    mockSearchWeb.mockResolvedValue([
      searchResult({ url: 'https://shop.example.com/warhammer', host: 'shop.example.com' }),
    ]);
    mockExtractPage.mockReturnValue(
      emptyPage({
        title: 'Warhammer Quest',
        description: 'A different game entirely.',
        image: 'https://shop.example.com/warhammer.jpg',
        images: ['https://shop.example.com/warhammer.jpg'],
      }),
    );
    mockFetchText.mockImplementation(async (url: string) => {
      if (url.includes('go-upc.com')) {
        return goUpcHtml({ title: 'Quest', image: 'https://go-upc.com/3d.jpg' });
      }
      if (url.includes('boardgamegeek.com/xmlapi2')) return '<html></html>';
      return '<html>no barcode here</html>';
    });

    const item = await tabletopAdapter.resolve(code, {});
    const urls = (item?.coverCandidates ?? []).map((candidate) => candidate.url);

    expect(urls).not.toContain('https://shop.example.com/warhammer.jpg');
    expect(item?.coverUrl).toBe('https://go-upc.com/3d.jpg');
  });

  it('derives a language from an explicit Idioma field', async () => {
    mockSearchWeb.mockResolvedValue([searchResult()]);
    mockExtractPage.mockReturnValue(
      emptyPage({
        title: 'A Game',
        description: 'A full retailer description of the game.',
        image: 'https://shop.example.com/cover.jpg',
        language: '',
      }),
    );
    mockFetchText.mockImplementation(async (url: string) => {
      if (url.includes('go-upc.com')) return '<html></html>';
      return '<html>Idioma: Castellano</html>';
    });

    const item = await tabletopAdapter.resolve(upc, {});

    expect(item?.language).toBe('spanish');
  });

  it('does not use a language that only appears in site chrome', async () => {
    mockSearchWeb.mockResolvedValue([searchResult()]);
    mockExtractPage.mockReturnValue(
      emptyPage({
        title: 'A Game',
        description: 'A full retailer description of the game.',
        image: 'https://shop.example.com/cover.jpg',
        language: '',
      }),
    );
    mockFetchText.mockImplementation(async (url: string) => {
      if (url.includes('go-upc.com')) return '<html></html>';
      return '<html><nav>English</nav></html>';
    });

    const item = await tabletopAdapter.resolve(upc, {});
    expect(item?.language).toBeUndefined();
  });

  it('enriches a verified GameUPC match from BoardGameGeek', async () => {
    routeJson(gameUpcPayload());
    routeText({ bgg: bggXml() });

    const item = await tabletopAdapter.resolve(upc, { bggToken: 'token-123' });

    expect(mockFetchText).toHaveBeenCalledWith(
      'https://boardgamegeek.com/xmlapi2/thing?id=123&type=boardgame&versions=1',
      20000,
      expect.objectContaining({ Authorization: 'Bearer token-123' }),
    );
    expect(item).toMatchObject({
      title: 'BGG Game',
      creators: 'Designer One, Designer Two',
      publisher: 'BGG Publisher',
      publishDate: '2020',
      description: 'A description from BoardGameGeek.',
      coverUrl: 'https://bgg.example.com/cover.jpg',
      players: '2-4',
      playTime: '30-60 min',
      ageGroup: '10+',
    });
  });

  it('adds the edition covers served with the BGG versions response', async () => {
    routeJson(gameUpcPayload());
    routeText({ bgg: bggVersionXml() });

    const item = await tabletopAdapter.resolve(upc, { bggToken: 'token-123' });
    const urls = (item?.coverCandidates ?? []).map((candidate) => candidate.url);

    expect(urls).toContain('https://bgg.example.com/cover.jpg');
    expect(urls).toContain('https://bgg.example.com/english-edition.jpg');
    expect(urls).toContain('https://bgg.example.com/german-edition.jpg');
    expect(urls).not.toContain('https://bgg.example.com/english-edition-thumb.jpg');
  });

  it('adds a GameUPC edition cover even without a BGG token', async () => {
    routeJson(
      gameUpcPayload({
        bgg_info: [
          {
            ...gameUpcPayload().bgg_info[0],
            versions: [
              {
                version_id: 456,
                language: 'Spanish',
                confidence: 99,
                image_url: 'https://cf.geekdo-images.com/x__small/pic456.jpg',
              },
            ],
          },
        ],
      }),
    );

    const item = await tabletopAdapter.resolve(upc, {});
    const urls = (item?.coverCandidates ?? []).map((candidate) => candidate.url);

    expect(urls).toContain('https://cf.geekdo-images.com/x__small/pic456.jpg');
  });

  it('matches a lower GameUPC BGG entry by title when the first one is wrong', async () => {
    routeJson({
      upc: upc.digits,
      name: 'Vampire: The Masquerade – Heritage',
      searched_for: 'Vampire The Masquerade : Chapters',
      bgg_info_status: 'choose_from_bgg_info_or_search',
      bgg_info: [
        {
          id: 257674,
          name: 'Vampire: The Masquerade – Heritage',
          confidence: 29,
          version_status: 'choose_from_versions',
          image_url: 'https://cf.geekdo-images.com/heritage/pic257674.jpg',
          versions: [],
        },
        {
          id: 277025,
          name: 'Vampire: The Masquerade – Chapters',
          confidence: 29,
          version_status: 'choose_from_versions',
          image_url: 'https://cf.geekdo-images.com/chapters/pic277025.jpg',
          versions: [
            {
              version_id: 680510,
              language: 'Spanish',
              image_url: 'https://cf.geekdo-images.com/chapters-es/pic680510.jpg',
            },
          ],
        },
      ],
    });
    routeText({
      goUpc: goUpcHtml({
        title: 'Vampire The Masquerade : Chapters',
        brand: 'Flyos',
        image: 'https://go-upc.com/chapters-3d.png',
      }),
    });

    const item = await tabletopAdapter.resolve(upc, {});
    const urls = (item?.coverCandidates ?? []).map((candidate) => candidate.url);

    expect(item?.title).toBe('Vampire The Masquerade : Chapters');
    expect(urls).toContain('https://cf.geekdo-images.com/chapters/pic277025.jpg');
    expect(urls).toContain('https://cf.geekdo-images.com/chapters-es/pic680510.jpg');
    expect(urls).not.toContain('https://cf.geekdo-images.com/heritage/pic257674.jpg');
  });

  it('strips an existing Bearer prefix from the BGG token', async () => {
    routeJson(gameUpcPayload());
    routeText({ bgg: bggXml() });

    await tabletopAdapter.resolve(upc, { bggToken: 'Bearer abc' });

    expect(mockFetchText).toHaveBeenCalledWith(
      expect.stringContaining('boardgamegeek.com'),
      expect.any(Number),
      expect.objectContaining({ Authorization: 'Bearer abc' }),
    );
  });

  it('uses the verified BGG edition dimensions', async () => {
    routeJson(
      gameUpcPayload({
        bgg_info: [
          {
            ...gameUpcPayload().bgg_info[0],
            versions: [{ version_id: 456, language: 'eng', published: 2020 }],
          },
        ],
      }),
    );
    routeText({ bgg: bggVersionXml() });

    const item = await tabletopAdapter.resolve(upc, { bggToken: 'token' });

    expect(item).toMatchObject({
      boxLengthMm: 370,
      boxWidthMm: 300,
      boxDepthMm: 70,
      boxWeightG: 1701,
      boxVersionId: 456,
      boxSizeSource: 'bgg-version',
    });
  });

  it('uses a typical edition when the scanned edition is unknown', async () => {
    routeJson(
      gameUpcPayload({
        bgg_info_status: 'suggested',
        bgg_info: [
          {
            ...gameUpcPayload().bgg_info[0],
            confidence: 93,
            version_status: 'suggested',
            versions: [],
          },
        ],
      }),
    );
    routeText({ bgg: bggVersionXml() });

    const item = await tabletopAdapter.resolve(upc, { bggToken: 'token' });

    expect(item).toMatchObject({
      boxLengthMm: 334,
      boxWidthMm: 299,
      boxDepthMm: 71,
      boxSizeSource: 'bgg-representative',
    });
    expect(item?.boxVersionId).toBeUndefined();
  });

  it('uses the matching language edition when the version id is missing', async () => {
    routeJson(
      gameUpcPayload({
        bgg_info: [
          {
            ...gameUpcPayload().bgg_info[0],
            versions: [{ language: 'eng' }],
          },
        ],
      }),
    );
    routeText({ bgg: bggVersionXml() });

    const item = await tabletopAdapter.resolve(upc, { bggToken: 'token' });

    expect(item).toMatchObject({
      boxLengthMm: 370,
      boxWidthMm: 300,
      boxDepthMm: 70,
      boxSizeSource: 'bgg-representative',
    });
    expect(item?.boxVersionId).toBeUndefined();
  });

  it('keeps basic BGG data when the versions request fails', async () => {
    routeJson(gameUpcPayload());
    mockFetchText.mockImplementation(async (url: string) => {
      if (url.includes('versions=1')) return '';
      if (url.includes('go-upc.com')) return '<html></html>';
      if (url.includes('boardgamegeek.com/xmlapi2')) return bggXml();
      return '<html></html>';
    });

    const item = await tabletopAdapter.resolve(upc, { bggToken: 'token' });

    expect(item?.title).toBe('BGG Game');
    expect(item?.boxLengthMm).toBeUndefined();
  });

  it('does not call BoardGameGeek without a token', async () => {
    routeJson(gameUpcPayload());

    await tabletopAdapter.resolve(upc, {});

    expect(
      mockFetchText.mock.calls.some(([url]) => String(url).includes('boardgamegeek.com/xmlapi2')),
    ).toBe(false);
  });

  it('ignores a BGG response without an item', async () => {
    routeJson(gameUpcPayload());
    routeText({ bgg: '<html>not xml</html>' });

    const item = await tabletopAdapter.resolve(upc, { bggToken: 'token' });
    expect(item?.title).toBe('A Game');
  });

  it('treats equal player counts and missing ranges correctly', async () => {
    routeJson(gameUpcPayload());
    routeText({
      bgg: `
        <item id="123">
          <name type="primary" value="Solo Game" />
          <minplayers value="1" />
          <maxplayers value="1" />
          <minplaytime value="45" />
          <maxplaytime value="45" />
          <minage value="8" />
        </item>
      `,
    });

    const item = await tabletopAdapter.resolve(upc, { bggToken: 'token' });
    expect(item).toMatchObject({
      players: '1',
      playTime: '45 min',
      ageGroup: '8+',
    });
  });
});

