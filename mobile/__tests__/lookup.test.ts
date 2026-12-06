import {
  lookupByIsbn,
  lookupGoodreadsByIsbn,
  lookupOpenLibraryByIsbn,
} from '../src/lookup';

const mockFetch = jest.fn();

function jsonResponse(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: jest.fn(async () => body),
  };
}

function pageResponse(body: string, url = 'https://www.goodreads.com/book/show/1.Book') {
  return {
    ok: true,
    status: 200,
    url,
    text: jest.fn(async () => body),
  };
}

function goodreadsPage({
  title = 'Changeling: The Dreaming',
  authors = ['Sam Chupp', 'Leif Jones'],
  image = 'https://m.media-amazon.com/images/S/compressed.photo.goodreads.com/books/1388616427i/19893.jpg',
  description = 'A long enough description of the book from Goodreads.',
} = {}) {
  return `
    <html>
      <head>
        <meta property="og:title" content="${title}" />
        <meta property="og:description" content="${description}" />
        <meta property="og:image" content="${image}" />
      </head>
      <body>
        <script type="application/ld+json">
          {
            "@type": "Book",
            "name": "${title}",
            "author": [${authors
              .map((name) => `{ "@type": "Person", "name": "${name}" }`)
              .join(', ')}],
            "isbn": "9781565047006"
          }
        </script>
      </body>
    </html>
  `;
}

const openLibraryPayload = {
  'ISBN:9780306406157': {
    title: 'The Book',
    subtitle: 'A Subtitle',
    authors: [{ name: 'Author One' }, { name: 'Author Two' }, {}],
    publishers: [{ name: 'Publisher One' }, { name: 'Publisher Two' }],
    publish_date: '1999',
    cover: { small: 'https://covers.example.com/s.jpg', medium: 'https://covers.example.com/m.jpg' },
    notes: 'A description from Open Library.',
  },
};

const googlePayload = {
  items: [
    {
      volumeInfo: {
        title: 'Google Book',
        subtitle: 'Google Subtitle',
        authors: ['Google Author', 42],
        publisher: 'Google Publisher',
        publishedDate: '2001-02-03',
        imageLinks: { thumbnail: 'http://books.google.com/cover.jpg' },
        description: 'A Google description.',
      },
    },
  ],
};

beforeEach(() => {
  mockFetch.mockReset();
  globalThis.fetch = mockFetch as unknown as typeof fetch;
});

describe('lookupByIsbn', () => {
  it('returns null immediately without an ISBN', async () => {
    expect(await lookupByIsbn(undefined)).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('maps an Open Library result', async () => {
    mockFetch.mockResolvedValue(jsonResponse(openLibraryPayload));

    expect(await lookupByIsbn('9780306406157')).toEqual({
      title: 'The Book',
      subtitle: 'A Subtitle',
      authors: ['Author One', 'Author Two'],
      publisher: 'Publisher One',
      publishDate: '1999',
      coverUrl: 'https://covers.example.com/m.jpg',
      description: 'A description from Open Library.',
      source: 'openlibrary',
    });
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('openlibrary.org/api/books?bibkeys=ISBN:9780306406157'),
      expect.objectContaining({ headers: { Accept: 'application/json' } }),
    );
  });

  it('falls back to Google Books when Open Library has no record', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({}))
      .mockResolvedValueOnce(jsonResponse(googlePayload));

    expect(await lookupByIsbn('9780306406157')).toEqual({
      title: 'Google Book',
      subtitle: 'Google Subtitle',
      authors: ['Google Author'],
      publisher: 'Google Publisher',
      publishDate: '2001-02-03',
      coverUrl: 'https://books.google.com/cover.jpg',
      description: 'A Google description.',
      source: 'google',
    });
  });

  it('falls back to Google Books when Open Library fails', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({}, false, 500))
      .mockResolvedValueOnce(jsonResponse(googlePayload));

    const result = await lookupByIsbn('9780306406157');
    expect(result?.source).toBe('google');
  });

  it('falls back to Google Books when Open Library throws', async () => {
    mockFetch
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(jsonResponse(googlePayload));

    const result = await lookupByIsbn('9780306406157');
    expect(result?.source).toBe('google');
  });

  it('returns null when both sources miss', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({}))
      .mockResolvedValueOnce(jsonResponse({ items: [] }));

    expect(await lookupByIsbn('9780306406157')).toBeNull();
  });

  it('uses Open Library cover fallbacks and an Untitled default', async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({
        'ISBN:9780306406157': {
          cover: { large: 'https://covers.example.com/l.jpg' },
          authors: [],
          publishers: [],
        },
      }),
    );

    const result = await lookupByIsbn('9780306406157');
    expect(result).toMatchObject({
      title: 'Untitled',
      authors: [],
      publisher: undefined,
      coverUrl: 'https://covers.example.com/l.jpg',
    });
  });

  it('ignores a Google volume without volumeInfo', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({}))
      .mockResolvedValueOnce(jsonResponse({ items: [{}] }));

    expect(await lookupByIsbn('9780306406157')).toBeNull();
  });

  it('keeps a Google result without a cover', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({}))
      .mockResolvedValueOnce(
        jsonResponse({ items: [{ volumeInfo: { title: 'No Cover' } }] }),
      );

    expect(await lookupByIsbn('9780306406157')).toMatchObject({
      title: 'No Cover',
      coverUrl: undefined,
      source: 'google',
    });
  });
});

describe('lookupOpenLibraryByIsbn', () => {
  it('only queries Open Library', async () => {
    mockFetch.mockResolvedValue(jsonResponse({}));
    expect(await lookupOpenLibraryByIsbn('9780306406157')).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

describe('lookupGoodreadsByIsbn', () => {
  it('maps the book JSON-LD, authors and cover from the Goodreads page', async () => {
    mockFetch.mockResolvedValue(
      pageResponse(goodreadsPage(), 'https://www.goodreads.com/book/show/19893.Changeling'),
    );

    expect(await lookupGoodreadsByIsbn('9781565047006')).toEqual({
      title: 'Changeling: The Dreaming',
      authors: ['Sam Chupp', 'Leif Jones'],
      publisher: undefined,
      publishDate: undefined,
      coverUrl:
        'https://m.media-amazon.com/images/S/compressed.photo.goodreads.com/books/1388616427i/19893.jpg',
      description: 'A long enough description of the book from Goodreads.',
      source: 'goodreads',
      sourceUrl: 'https://www.goodreads.com/book/show/19893.Changeling',
    });
    expect(mockFetch).toHaveBeenCalledWith(
      'https://www.goodreads.com/book/isbn/9781565047006',
      expect.objectContaining({
        headers: expect.objectContaining({
          Accept: 'text/html,application/xhtml+xml',
        }),
      }),
    );
  });

  it('does not treat Goodreads social or no-photo assets as covers', async () => {
    mockFetch.mockResolvedValue(
      pageResponse(
        goodreadsPage({
          image:
            'https://s.gr-assets.com/assets/facebook/goodreads_wide-e23f6858b6bf20dcaf8493237a214a0e.png',
        }),
      ),
    );

    const result = await lookupGoodreadsByIsbn('9781565047006');
    expect(result?.coverUrl).toBeUndefined();
    expect(result?.title).toBe('Changeling: The Dreaming');
  });

  it('returns null when Goodreads has no book page', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 404,
      text: jest.fn(async () => 'Page not found'),
    });

    expect(await lookupGoodreadsByIsbn('9780000000000')).toBeNull();
  });

  it('ignores a robot-check page', async () => {
    mockFetch.mockResolvedValue(
      pageResponse(
        '<html><head><title>Robot Check</title></head><body>Please confirm you are not a robot.</body></html>',
      ),
    );

    expect(await lookupGoodreadsByIsbn('9781565047006')).toBeNull();
  });

  it('falls back to og:title and og:image when JSON-LD is missing', async () => {
    mockFetch.mockResolvedValue(
      pageResponse(`
        <html>
          <head>
            <meta property="og:title" content="Fallback Title" />
            <meta property="og:image" content="https://images.example.com/cover.jpg" />
          </head>
        </html>
      `),
    );

    expect(await lookupGoodreadsByIsbn('9780306406157')).toMatchObject({
      title: 'Fallback Title',
      authors: [],
      coverUrl: 'https://images.example.com/cover.jpg',
      source: 'goodreads',
    });
  });
});
