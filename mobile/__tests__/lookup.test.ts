import { lookupByIsbn, lookupOpenLibraryByIsbn } from '../src/lookup';

const mockFetch = jest.fn();

function jsonResponse(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: jest.fn(async () => body),
  };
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
