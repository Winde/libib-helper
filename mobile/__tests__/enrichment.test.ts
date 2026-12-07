import AsyncStorage from '@react-native-async-storage/async-storage';
import type { EnrichedBook } from '../src/enrichment';
import { resolveExternalBook } from '../src/enrichment';

const mockFetch = jest.fn();
const CACHE_PREFIX = 'libib.enrichment.v7.';
const DAY = 24 * 60 * 60 * 1000;

function okText(body: string) {
  return {
    ok: true,
    status: 200,
    text: jest.fn(async () => body),
    json: jest.fn(async () => JSON.parse(body) as unknown),
  };
}

function okJson(body: unknown) {
  return {
    ok: true,
    status: 200,
    text: jest.fn(async () => JSON.stringify(body)),
    json: jest.fn(async () => body as unknown),
  };
}

function notFound() {
  return {
    ok: false,
    status: 404,
    text: jest.fn(async () => ''),
    json: jest.fn(async () => null),
  };
}

function goodBook(overrides: Partial<EnrichedBook> = {}): EnrichedBook {
  return {
    title: 'A Good Book',
    creators: 'An Author',
    publisher: 'A Publisher',
    publishDate: '2020',
    description: 'A useful and sufficiently long description of this book.',
    price: '',
    coverUrl: 'https://covers.example.com/book.jpg',
    sourceUrl: 'https://shop.example.com/book',
    sourceName: 'shop.example.com',
    isbn13: '9780306406157',
    isbn10: '0306406152',
    ...overrides,
  };
}

function openLibraryPayload(overrides: Record<string, unknown> = {}) {
  return {
    'ISBN:9780306406157': {
      title: 'Open Library Book',
      authors: [{ name: 'OL Author' }],
      publishers: [{ name: 'OL Publisher' }],
      publish_date: '1999',
      cover: { medium: 'https://covers.openlibrary.org/book.jpg' },
      notes: 'An Open Library description that is definitely long enough.',
    },
    ...overrides,
  };
}

const SPANISH_ISBN = '9788400000001';

function todostuslibrosSearch(link = `https://www.todostuslibros.com/libros/book_${SPANISH_ISBN}`) {
  return `<html><a href="${link}">Book</a></html>`;
}

function todostuslibrosProduct() {
  return `
    <html>
      <head>
        <meta property="og:title" content="El Libro" />
        <meta property="og:description" content="Una descripción larga y útil del libro para la ficha." />
        <meta property="og:image" content="https://www.todostuslibros.com/cover.jpg" />
        <script type="application/ld+json">
          {
            "@type": "Book",
            "author": [{ "name": "Autor" }],
            "publisher": { "name": "Editorial" },
            "inLanguage": "spa"
          }
        </script>
      </head>
    </html>
  `;
}

function duckDuckGo(results: { url: string; title?: string; snippet?: string }[]) {
  const rows = results
    .map(
      ({ url, title = 'Result', snippet = 'Snippet' }) => `
        <a class="result__a" href="https://duckduckgo.com/l/?uddg=${encodeURIComponent(
          url,
        )}&rut=x">${title}</a>
        <a class="result__snippet">${snippet}</a>
      `,
    )
    .join('');
  return `<html>${rows}</html>`;
}

function retailerPage({
  title = 'Retailer Book',
  description = 'A complete retailer description that is long enough to pass the quality check.',
  image = 'https://shop.example.com/cover.jpg',
  images = [] as string[],
} = {}) {
  return `
    <html>
      <head>
        <meta property="og:title" content="${title}" />
        <meta property="og:description" content="${description}" />
        <meta property="og:image" content="${image}" />
      </head>
      <body>${images.map((src) => `<img src="${src}" />`).join('')}</body>
    </html>
  `;
}

function goodreadsPage({
  title = 'Wraith: The Oblivion',
  author = 'Wraith Author',
  image = 'https://m.media-amazon.com/images/S/compressed.photo.goodreads.com/books/1310359058i/738157.jpg',
} = {}) {
  return `
    <html>
      <head>
        <meta property="og:title" content="${title}" />
        <meta property="og:description" content="A long enough Goodreads description of this old RPG book." />
        <meta property="og:image" content="${image}" />
      </head>
      <body>
        <script type="application/ld+json">
          { "@type": "Book", "name": "${title}", "author": [{ "name": "${author}" }] }
        </script>
      </body>
    </html>
  `;
}

function amazonPage({
  hiRes = 'https://m.media-amazon.com/images/I/91j4KRCRw8L._AC_SL1500_.jpg',
  landing,
}: {
  hiRes?: string;
  landing?: string;
} = {}) {
  const landingMeta = landing ? `"landingImageUrl":"${landing}",` : '';
  return `
    <html>
      <head><title>Amazon.com: D&amp;D: World of Warcraft (Alternate Cover)</title></head>
      <body>
        <script>
          ${landingMeta}
          'colorImages': { 'initial': A.$.parseJSON('[{"hiRes":"${hiRes}","thumb":"https://m.media-amazon.com/images/I/51LyE5hpaxL._AC_US40_.jpg"}]') }
        </script>
      </body>
    </html>
  `;
}

function shopMockupPage({
  title = 'DND RPG WORLD OF WARCRAFT ALT COVER HC',
  image = 'https://media.rainpos.com/12224/raw_2026_11_09T074912.415.jfif',
} = {}) {
  return `
    <html>
      <head>
        <meta property="og:title" content="${title}" />
        <meta property="og:description" content="A long enough shop description of the book." />
        <meta property="og:image" content="https://media.rainpos.com/" />
      </head>
      <body><img src="${image}" /></body>
    </html>
  `;
}

beforeEach(async () => {
  mockFetch.mockReset();
  globalThis.fetch = mockFetch as unknown as typeof fetch;
  await AsyncStorage.clear();
});

describe('cache behavior', () => {
  it('returns a complete cached book without any network calls', async () => {
    const book = goodBook();
    await AsyncStorage.setItem(
      `${CACHE_PREFIX}9780306406157`,
      JSON.stringify({ at: Date.now(), book }),
    );

    expect(await resolveExternalBook('9780306406157')).toEqual(book);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('preserves cover candidates in the cache', async () => {
    const book = goodBook({
      coverCandidates: [
        {
          url: 'https://covers.example.com/book.jpg',
          source: 'shop.example.com',
          position: 0,
          prior: 3,
        },
      ],
    });
    await AsyncStorage.setItem(
      `${CACHE_PREFIX}9780306406157`,
      JSON.stringify({ at: Date.now(), book }),
    );

    expect(await resolveExternalBook('9780306406157')).toEqual(book);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('keeps a complete cached book for 30 days', async () => {
    const book = goodBook();
    await AsyncStorage.setItem(
      `${CACHE_PREFIX}9780306406157`,
      JSON.stringify({ at: Date.now() - 29 * DAY, book }),
    );
    mockFetch.mockResolvedValue(notFound());

    expect(await resolveExternalBook('9780306406157')).toEqual(book);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('refreshes a complete cached book after 30 days', async () => {
    const book = goodBook();
    await AsyncStorage.setItem(
      `${CACHE_PREFIX}9780306406157`,
      JSON.stringify({ at: Date.now() - 31 * DAY, book }),
    );
    mockFetch.mockResolvedValue(notFound());

    expect(await resolveExternalBook('9780306406157')).toBeNull();
    expect(mockFetch).toHaveBeenCalled();
  });

  it('keeps an incomplete cached book for 24 hours', async () => {
    const book = goodBook({ creators: '', publisher: '', coverUrl: undefined });
    await AsyncStorage.setItem(
      `${CACHE_PREFIX}9780306406157`,
      JSON.stringify({ at: Date.now() - 23 * 60 * 60 * 1000, book }),
    );

    expect(await resolveExternalBook('9780306406157')).toEqual(book);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('refreshes an incomplete cached book after 24 hours', async () => {
    const book = goodBook({ creators: '', publisher: '', coverUrl: undefined });
    await AsyncStorage.setItem(
      `${CACHE_PREFIX}9780306406157`,
      JSON.stringify({ at: Date.now() - 25 * 60 * 60 * 1000, book }),
    );
    mockFetch.mockResolvedValue(notFound());

    expect(await resolveExternalBook('9780306406157')).toBeNull();
    expect(mockFetch).toHaveBeenCalled();
  });

  it('ignores corrupt or incomplete cache records', async () => {
    await AsyncStorage.setItem(`${CACHE_PREFIX}9780306406157`, '{broken');
    mockFetch.mockResolvedValue(notFound());
    expect(await resolveExternalBook('9780306406157')).toBeNull();

    await AsyncStorage.setItem(
      `${CACHE_PREFIX}9780306406157`,
      JSON.stringify({ book: goodBook() }),
    );
    expect(await resolveExternalBook('9780306406157')).toBeNull();
  });

  it('survives a failing cache read and writes the result back', async () => {
    const getItem = jest
      .spyOn(AsyncStorage, 'getItem')
      .mockRejectedValueOnce(new Error('storage unavailable'));
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes('openlibrary.org')) return okJson(openLibraryPayload());
      return notFound();
    });

    const result = await resolveExternalBook('9780306406157');

    expect(result?.title).toBe('Open Library Book');
    expect(getItem).toHaveBeenCalled();

    const cached = await AsyncStorage.getItem(`${CACHE_PREFIX}9780306406157`);
    expect(JSON.parse(cached as string).book.title).toBe('Open Library Book');
    getItem.mockRestore();
  });
});

describe('ISBN providers', () => {
  it('merges an Open Library result and still tries the web when it is not retailer-quality', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes('openlibrary.org')) return okJson(openLibraryPayload());
      if (String(url).includes('html.duckduckgo.com')) return okText('<html></html>');
      return notFound();
    });

    const result = await resolveExternalBook('9780306406157');

    expect(result).toMatchObject({
      title: 'Open Library Book',
      creators: 'OL Author',
      publisher: 'OL Publisher',
      publishDate: '1999',
      description: 'An Open Library description that is definitely long enough.',
      coverUrl: 'https://covers.openlibrary.org/book.jpg',
      sourceName: 'openlibrary.org',
      sourceUrl: 'https://openlibrary.org/isbn/9780306406157',
      isbn13: '9780306406157',
      language: '',
    });
    expect(
      mockFetch.mock.calls.some(([url]) => String(url).includes('html.duckduckgo.com')),
    ).toBe(true);
  });

  it('keeps an Open Library cover when a later source has none', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('openlibrary.org')) return okJson(openLibraryPayload());
      if (value.includes('html.duckduckgo.com')) {
        return okText(
          duckDuckGo([{ url: 'https://shop.example.com/book' }]),
        );
      }
      if (value === 'https://shop.example.com/book') {
        return okText(retailerPage({ image: '' }));
      }
      return notFound();
    });

    const result = await resolveExternalBook('9780306406157');
    expect(result?.coverUrl).toBe('https://covers.openlibrary.org/book.jpg');
  });

  it('returns null when every provider and the web search miss', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes('html.duckduckgo.com')) return okText('<html></html>');
      return notFound();
    });

    expect(await resolveExternalBook('9780306406157')).toBeNull();
  });

  it('falls back to the publisher prefix when no source knows the publisher', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes('openlibrary.org')) {
        return okJson(
          openLibraryPayload({
            'ISBN:9780786970100': {
              title: 'Player Handbook',
              authors: [],
              cover: { medium: 'https://covers.example.com/phb.jpg' },
            },
          }),
        );
      }
      return notFound();
    });

    const result = await resolveExternalBook('9780786970100');
    expect(result?.publisher).toBe('Wizards of the Coast');
  });
});

describe('Goodreads fallback', () => {
  it('uses a Goodreads cover when Open Library has a record but no cover', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('openlibrary.org')) {
        return okJson(
          openLibraryPayload({
            'ISBN:9781565041332': {
              title: 'Wraith',
              authors: [{ name: 'Wraith Author' }],
              cover: undefined,
            },
          }),
        );
      }
      if (value.includes('goodreads.com/book/isbn/')) return okText(goodreadsPage());
      return notFound();
    });

    const result = await resolveExternalBook('9781565041332');

    expect(result).toMatchObject({
      title: 'Wraith: The Oblivion',
      creators: 'Wraith Author',
      coverUrl:
        'https://m.media-amazon.com/images/S/compressed.photo.goodreads.com/books/1310359058i/738157.jpg',
      sourceName: 'goodreads.com',
      sourceUrl: 'https://www.goodreads.com/book/isbn/9781565041332',
    });
    expect(result?.coverCandidates).toEqual([
      expect.objectContaining({
        url: 'https://m.media-amazon.com/images/S/compressed.photo.goodreads.com/books/1310359058i/738157.jpg',
        source: 'goodreads.com',
      }),
    ]);
    expect(
      mockFetch.mock.calls.some(([url]) => String(url).includes('html.duckduckgo.com')),
    ).toBe(false);
  });

  it('ignores the Goodreads social fallback and still searches the web', async () => {
    const shopUrl = 'https://shop.example.com/book';
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('openlibrary.org')) return okJson({});
      if (value.includes('goodreads.com/book/isbn/')) {
        return okText(
          goodreadsPage({
            image:
              'https://s.gr-assets.com/assets/facebook/goodreads_wide-e23f6858b6bf20dcaf8493237a214a0e.png',
          }),
        );
      }
      if (value.includes('html.duckduckgo.com')) {
        return okText(duckDuckGo([{ url: shopUrl }]));
      }
      if (value === shopUrl) return okText(retailerPage());
      return notFound();
    });

    const result = await resolveExternalBook('9781565041332');
    const urls = (result?.coverCandidates ?? []).map((candidate) => candidate.url);

    expect(result?.coverUrl).toBe('https://shop.example.com/cover.jpg');
    expect(urls).not.toEqual(
      expect.arrayContaining([expect.stringContaining('gr-assets.com')]),
    );
    expect(
      mockFetch.mock.calls.some(([url]) => String(url).includes('html.duckduckgo.com')),
    ).toBe(true);
  });
});

describe('shop image filtering', () => {
  it('ignores libreriaproteo site chrome and uses the ISBN-named cover', async () => {
    const pageUrl = 'https://www.libreriaproteo.com/libro/ver/1-book.html';
    const realCover =
      'https://www.libreriaproteo.com/portadas//1/5/2/0/2/9780306406152.JPG';
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('html.duckduckgo.com')) {
        return okText(duckDuckGo([{ url: pageUrl }]));
      }
      if (value === pageUrl) {
        return okText(
          retailerPage({
            title: 'The Book',
            image:
              'https://www.libreriaproteo.com/Images/Web/ie8-panel/warning_bar_0000_us.jpg',
            images: [
              'https://www.libreriaproteo.com/portadas//veleta.JPG',
              realCover,
              'https://www.libreriaproteo.com/Documentos/Eventos/evento-2474.jpg',
            ],
          }),
        );
      }
      return notFound();
    });

    const result = await resolveExternalBook('9780306406157');
    expect(result?.coverUrl).toBe(realCover);
    expect(result?.coverCandidates?.map((candidate) => candidate.url)).toEqual([realCover]);
  });

  it('does not turn libreriaproteo chrome into a cover', async () => {
    const pageUrl = 'https://www.libreriaproteo.com/libro/ver/2-book.html';
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('html.duckduckgo.com')) {
        return okText(duckDuckGo([{ url: pageUrl }]));
      }
      if (value === pageUrl) {
        return okText(
          retailerPage({
            title: 'The Book',
            image:
              'https://www.libreriaproteo.com/Images/Web/ie8-panel/warning_bar_0000_us.jpg',
            images: [
              'https://www.libreriaproteo.com/portadas//veleta.JPG',
              'https://www.libreriaproteo.com/Documentos/Eventos/evento-2474.jpg',
            ],
          }),
        );
      }
      return notFound();
    });

    const result = await resolveExternalBook('9780306406157');
    expect(result?.coverUrl).toBeUndefined();
    expect(result?.coverCandidates).toEqual([]);
  });
});

describe('Spanish ISBN shortcut', () => {
  it('uses todostuslibros before the general web search', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('todostuslibros.com/busquedas')) {
        return okText(todostuslibrosSearch());
      }
      if (value.includes('todostuslibros.com/libros/')) {
        return okText(todostuslibrosProduct());
      }
      return notFound();
    });

    const result = await resolveExternalBook(SPANISH_ISBN);

    expect(result).toMatchObject({
      title: 'El Libro',
      creators: 'Autor',
      publisher: 'Editorial',
      description: 'Una descripción larga y útil del libro para la ficha.',
      coverUrl: 'https://www.todostuslibros.com/cover.jpg',
      sourceName: 'todostuslibros.com',
      sourceUrl: `https://www.todostuslibros.com/libros/book_${SPANISH_ISBN}`,
      language: 'spanish',
      sources: [
        {
          name: 'todostuslibros.com',
          url: `https://www.todostuslibros.com/libros/book_${SPANISH_ISBN}`,
        },
      ],
    });
    expect(
      mockFetch.mock.calls.some(([url]) => String(url).includes('html.duckduckgo.com')),
    ).toBe(false);
  });

  it('uses the first search link when none contains the barcode', async () => {
    const fallbackUrl = 'https://www.todostuslibros.com/libros/other-book';
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('busquedas')) return okText(todostuslibrosSearch(fallbackUrl));
      if (value === fallbackUrl) return okText(todostuslibrosProduct());
      return notFound();
    });

    const result = await resolveExternalBook(SPANISH_ISBN);
    expect(result?.sourceUrl).toBe(fallbackUrl);
  });

  it('cleans an ISBN suffix from the title', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('busquedas')) return okText(todostuslibrosSearch());
      if (value.includes('/libros/')) {
        return okText(
          todostuslibrosProduct().replace('content="El Libro"', 'content="El Libro - ISBN 978-84-0000-000-1"'),
        );
      }
      return notFound();
    });

    const result = await resolveExternalBook(SPANISH_ISBN);
    expect(result?.title).toBe('El Libro');
  });

  it('ignores a Spanish page without a title or cover', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('busquedas')) return okText(todostuslibrosSearch());
      if (value.includes('/libros/')) return okText('<html><head></head></html>');
      return notFound();
    });

    expect(await resolveExternalBook(SPANISH_ISBN)).toBeNull();
  });

  it('falls back when the Spanish search has no links', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes('busquedas')) return okText('<html></html>');
      return notFound();
    });

    expect(await resolveExternalBook(SPANISH_ISBN)).toBeNull();
  });

  it('does not add a todostuslibros watermark placeholder as a candidate', async () => {
    const shopUrl = 'https://shop.example.com/book';
    const marked = 'https://static.cegal.es/imagenes/marcadas/9788494/book.gif';
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('busquedas')) return okText(todostuslibrosSearch());
      if (value.includes('/libros/')) {
        return okText(
          todostuslibrosProduct().replace(
            'https://www.todostuslibros.com/cover.jpg',
            marked,
          ),
        );
      }
      if (value.includes('html.duckduckgo.com')) {
        return okText(duckDuckGo([{ url: shopUrl }]));
      }
      if (value === shopUrl) {
        return okText(retailerPage({ image: 'https://shop.example.com/cover.jpg' }));
      }
      return notFound();
    });

    const result = await resolveExternalBook(SPANISH_ISBN);
    const urls = (result?.coverCandidates ?? []).map((candidate) => candidate.url);

    expect(result?.coverUrl).toBe('https://shop.example.com/cover.jpg');
    expect(urls).toContain('https://shop.example.com/cover.jpg');
    expect(urls).not.toContain(marked);
    expect(
      mockFetch.mock.calls.some(([url]) => String(url).includes('html.duckduckgo.com')),
    ).toBe(true);
  });

  it('only takes the shortcut for 97884 ISBNs', async () => {
    mockFetch.mockResolvedValue(notFound());

    await resolveExternalBook('9780306406157');

    expect(
      mockFetch.mock.calls.some(([url]) => String(url).includes('todostuslibros')),
    ).toBe(false);
  });
});

describe('web search layer', () => {
  it('builds candidates from search results and merges the best source', async () => {
    const shopUrl = 'https://shop.example.com/book';
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('html.duckduckgo.com')) {
        return okText(
          duckDuckGo([
            {
              url: shopUrl,
              title: 'Retailer Book &amp; More',
              snippet: 'A short snippet.',
            },
          ]),
        );
      }
      if (value === shopUrl) return okText(retailerPage());
      return notFound();
    });

    const result = await resolveExternalBook('9780306406157');

    expect(result).toMatchObject({
      title: 'Retailer Book',
      description:
        'A complete retailer description that is long enough to pass the quality check.',
      coverUrl: 'https://shop.example.com/cover.jpg',
      sourceName: 'shop.example.com',
      sourceUrl: shopUrl,
      sources: [{ name: 'shop.example.com', url: shopUrl }],
    });
  });

  it('keeps the primary retailer cover, not footer or gallery images', async () => {
    const shopUrl = 'https://shop.example.com/book';
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('html.duckduckgo.com')) {
        return okText(duckDuckGo([{ url: shopUrl }]));
      }
      if (value === shopUrl) {
        return okText(
          retailerPage({
            images: [
              'https://shop.example.com/logo.png',
              'https://shop.example.com/cover-large.jpg',
              'https://shop.example.com/back.jpg',
            ],
          }),
        );
      }
      return notFound();
    });

    const result = await resolveExternalBook('9780306406157');
    const urls = (result?.coverCandidates ?? []).map((candidate) => candidate.url);

    expect(urls).toEqual(['https://shop.example.com/cover.jpg']);
    expect(result?.coverCandidates?.[0]).toMatchObject({
      source: 'shop.example.com',
      position: 0,
    });
  });

  it('combines the Open Library cover with later retailer candidates', async () => {
    const shopUrl = 'https://shop.example.com/book';
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('openlibrary.org')) return okJson(openLibraryPayload());
      if (value.includes('html.duckduckgo.com')) {
        return okText(duckDuckGo([{ url: shopUrl }]));
      }
      if (value === shopUrl) {
        return okText(
          retailerPage({
            images: ['https://shop.example.com/cover-large.jpg'],
          }),
        );
      }
      return notFound();
    });

    const result = await resolveExternalBook('9780306406157');
    const urls = (result?.coverCandidates ?? []).map((candidate) => candidate.url);

    expect(urls).toEqual(
      expect.arrayContaining([
        'https://covers.openlibrary.org/book.jpg',
        'https://shop.example.com/cover.jpg',
      ]),
    );
  });

  it('ignores an Amazon-style flyout placeholder and keeps the real image', async () => {
    const shopUrl = 'https://shop.example.com/book';
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('html.duckduckgo.com')) {
        return okText(duckDuckGo([{ url: shopUrl }]));
      }
      if (value === shopUrl) {
        return okText(
          retailerPage({
            image:
              'https://images-na.ssl-images-amazon.com/images/G/01/omaha/images/yoda/flyout_72dpi.png',
            images: ['https://shop.example.com/real-cover.jpg'],
          }),
        );
      }
      return notFound();
    });

    const result = await resolveExternalBook('9780306406157');
    const urls = (result?.coverCandidates ?? []).map((candidate) => candidate.url);

    expect(result?.coverUrl).toBe('https://shop.example.com/real-cover.jpg');
    expect(urls).toEqual(['https://shop.example.com/real-cover.jpg']);
  });

  it('skips search-result pages that cannot be fetched', async () => {
    const shopUrl = 'https://shop.example.com/book';
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('html.duckduckgo.com')) {
        return okText(duckDuckGo([{ url: shopUrl }]));
      }
      return notFound();
    });

    expect(await resolveExternalBook('9780306406157')).toBeNull();
  });

  it('skips pages without a title or image', async () => {
    const shopUrl = 'https://shop.example.com/empty';
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('html.duckduckgo.com')) {
        return okText(duckDuckGo([{ url: shopUrl }]));
      }
      if (value === shopUrl) return okText('<html><head></head></html>');
      return notFound();
    });

    expect(await resolveExternalBook('9780306406157')).toBeNull();
  });

  it('deduplicates contributing sources by name', async () => {
    const first = 'https://shop.example.com/one';
    const second = 'https://shop.example.com/two';
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('html.duckduckgo.com')) {
        return okText(duckDuckGo([{ url: first }, { url: second }]));
      }
      if (value === first || value === second) return okText(retailerPage());
      return notFound();
    });

    const result = await resolveExternalBook('9780306406157');
    expect(result?.sources).toEqual([{ name: 'shop.example.com', url: first }]);
  });

  it('uses non-shop results even when a preferred shop is present', async () => {
    const shopUrl = 'https://www.just4fun.ca/shop/ROLEPLAYING-GAMES/DND/p/book.htm';
    const bookstoreUrl = 'https://books.example.com/9780306406157';
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('openlibrary.org')) return okJson({});
      if (value.includes('goodreads.com/book/isbn/')) return notFound();
      if (value.includes('html.duckduckgo.com')) {
        return okText(duckDuckGo([{ url: shopUrl }, { url: bookstoreUrl }]));
      }
      if (value === shopUrl) {
        return okText(
          retailerPage({ image: 'https://media.rainpos.com/12224/angled.jfif' }),
        );
      }
      if (value === bookstoreUrl) {
        return okText(
          retailerPage({ image: 'https://books.example.com/flat-cover.jpg' }),
        );
      }
      return notFound();
    });

    const result = await resolveExternalBook('9780306406157');
    const urls = (result?.coverCandidates ?? []).map((candidate) => candidate.url);

    expect(urls).toEqual(
      expect.arrayContaining([
        'https://media.rainpos.com/12224/angled.jfif',
        'https://books.example.com/flat-cover.jpg',
      ]),
    );
    expect(mockFetch.mock.calls.some(([url]) => String(url) === bookstoreUrl)).toBe(true);
  });
});

describe('cover-only shop matches', () => {
  const shopCover = 'https://www.kartele33.es/2912-large_default/guia.jpg';

  function shopJson() {
    return JSON.stringify({
      products: [
        {
          name: 'A Shop Title That Must Not Become Metadata',
          reference: '9780306406157',
          canonical_url: 'https://www.kartele33.es/juegos-de-rol/4434-guia.html',
          cover: { large: { url: shopCover } },
        },
      ],
    });
  }

  it('adds a shop cover without using its title or other fields as metadata', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('openlibrary.org')) {
        return okJson(
          openLibraryPayload({
            'ISBN:9780306406157': {
              title: 'Open Library Book',
              authors: [{ name: 'OL Author' }],
              publishers: [{ name: 'OL Publisher' }],
              cover: undefined,
            },
          }),
        );
      }
      if (value.includes('kartele33.es') && value.includes('ajax=1')) {
        return okText(shopJson());
      }
      return notFound();
    });

    const result = await resolveExternalBook('9780306406157');

    expect(result).toMatchObject({
      title: 'Open Library Book',
      creators: 'OL Author',
      publisher: 'OL Publisher',
    });
    expect(result?.coverCandidates?.map((candidate) => candidate.url)).toContain(shopCover);
    expect(result?.title).not.toContain('Shop Title');
  });

  it('fills a known shelf title when every candidate is cover-only', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('kartele33.es') && value.includes('ajax=1')) {
        return okText(shopJson());
      }
      return notFound();
    });

    const result = await resolveExternalBook('9780306406157', {
      title: 'Known Shelf Title',
    });

    expect(result).toMatchObject({
      title: 'Known Shelf Title',
      creators: '',
      publisher: '',
    });
    expect(result?.coverCandidates?.map((candidate) => candidate.url)).toContain(shopCover);
  });

  it('does not cache a cover-only result for a later barcode scan', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('kartele33.es') && value.includes('ajax=1')) {
        return okText(shopJson());
      }
      return notFound();
    });

    await resolveExternalBook('9780306406157', { title: 'Known Shelf Title' });

    expect(await AsyncStorage.getItem(`${CACHE_PREFIX}9780306406157`)).toBeFalsy();
  });
});

describe('flat cover fallback', () => {
  it('adds the Amazon scan when the only web result is a shop mockup', async () => {
    const shopUrl =
      'https://www.just4fun.ca/shop/ROLEPLAYING-GAMES/DND/p/DND-RPG-WORLD-OF-WARCRAFT-ALT-COVER-HC.htm';
    const mockup = 'https://media.rainpos.com/12224/raw_2026_11_09T074912.415.jfif';
    const flat = 'https://m.media-amazon.com/images/I/91j4KRCRw8L._AC_SL1500_.jpg';

    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('openlibrary.org')) return okJson({});
      if (value.includes('goodreads.com/book/isbn/')) return notFound();
      if (value.includes('html.duckduckgo.com')) {
        return okText(duckDuckGo([{ url: shopUrl }]));
      }
      if (value === shopUrl) return okText(shopMockupPage());
      if (value === 'https://www.amazon.com/dp/0786970111') return okText(amazonPage());
      return notFound();
    });

    const result = await resolveExternalBook('9780786970117');
    const candidates = result?.coverCandidates ?? [];

    expect(candidates.map((candidate) => candidate.url)).toEqual([mockup, flat]);
    expect(candidates[1]).toMatchObject({
      source: 'amazon.com',
      position: 0,
    });
    expect(result?.title).toBe('DND RPG WORLD OF WARCRAFT ALT COVER HC');
  });

  it('does not call Amazon when there are already two covers', async () => {
    const first = 'https://one.example.com/cover.jpg';
    const second = 'https://two.example.com/cover.jpg';
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('openlibrary.org')) return okJson({});
      if (value.includes('goodreads.com/book/isbn/')) return notFound();
      if (value.includes('html.duckduckgo.com')) {
        return okText(duckDuckGo([{ url: first }, { url: second }]));
      }
      if (value === first) return okText(retailerPage({ image: first }));
      if (value === second) return okText(retailerPage({ image: second }));
      return notFound();
    });

    await resolveExternalBook('9780306406157');

    expect(
      mockFetch.mock.calls.some(([url]) => String(url).includes('amazon.com')),
    ).toBe(false);
  });
});
