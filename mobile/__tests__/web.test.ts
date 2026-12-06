import {
  decodeEntities,
  extractPage,
  fetchJson,
  fetchText,
  searchWeb,
  stripTags,
} from '../src/adapters/web';

const mockFetch = jest.fn();

function htmlResponse(body: string, ok = true, status = 200) {
  return {
    ok,
    status,
    text: jest.fn(async () => body),
    json: jest.fn(async () => JSON.parse(body) as unknown),
  };
}

beforeEach(() => {
  mockFetch.mockReset();
  globalThis.fetch = mockFetch as unknown as typeof fetch;
});

describe('decodeEntities', () => {
  it('decodes numeric, hex and named entities', () => {
    expect(decodeEntities('&amp; &lt; &gt; &quot; &apos; &nbsp;')).toBe('& < > " \'  ');
    expect(decodeEntities('caf&eacute; &ntilde; &mdash; &hellip;')).toBe('café ñ — …');
    expect(decodeEntities('&#65;&#x42;')).toBe('AB');
  });

  it('leaves unknown entities alone', () => {
    expect(decodeEntities('&unknown;')).toBe('&unknown;');
  });
});

describe('stripTags', () => {
  it('removes tags, collapses whitespace and decodes entities', () => {
    expect(stripTags('<b>Hello</b>\n  <i>world</i> &amp; friends')).toBe(
      'Hello world & friends',
    );
  });
});

describe('extractPage', () => {
  const pageUrl = 'https://shop.example.com/products/game';

  function page(html: string) {
    return extractPage(html, pageUrl, 'Fallback Title', 'Fallback snippet');
  }

  it('reads Open Graph metadata and a JSON-LD product', () => {
    const html = `
      <html>
        <head>
          <meta property="og:title" content="The &amp; Game" />
          <meta property="og:description" content="An <b>epic</b> game." />
          <meta property="og:image" content="/images/cover.jpg" />
        </head>
        <body>
          <script type="application/ld+json">
            {
              "@type": "Product",
              "brand": { "name": "Brand Co" },
              "publisher": { "name": "Publisher Co" },
              "author": [{ "name": "Designer One" }, "Designer Two"],
              "offers": [{ "price": 29.95 }],
              "datePublished": "2024-05-01",
              "inLanguage": "spa"
            }
          </script>
        </body>
      </html>
    `;

    expect(page(html)).toEqual({
      title: 'The & Game',
      description: 'An epic game.',
      image: 'https://shop.example.com/images/cover.jpg',
      images: ['https://shop.example.com/images/cover.jpg'],
      price: '29.95',
      brand: 'Brand Co',
      publisher: 'Publisher Co',
      creators: 'Designer One, Designer Two',
      published: '2024-05-01',
      language: 'spanish',
    });
  });

  it('falls back to twitter, title and the search result', () => {
    const html = `
      <html>
        <head>
          <meta name="twitter:title" content="Twitter title" />
          <meta name="twitter:description" content="Twitter description" />
          <title>Page title</title>
        </head>
      </html>
    `;

    expect(page(html)).toMatchObject({
      title: 'Twitter title',
      description: 'Twitter description',
      image: undefined,
      price: '',
      brand: '',
      publisher: '',
      creators: '',
      published: '',
      language: '',
    });
  });

  it('uses the document title when no social metadata exists', () => {
    const html = '<html><head><title>Only a title</title></head></html>';
    expect(page(html).title).toBe('Only a title');
  });

  it('uses the fallback title and snippet when the page has neither', () => {
    const extracted = page('<html><head></head><body></body></html>');
    expect(extracted.title).toBe('Fallback Title');
    expect(extracted.description).toBe('Fallback snippet');
  });

  it('prefers a product-like image over logos and placeholders', () => {
    const html = `
      <html>
        <head><meta property="og:image" content="/img/logo.png" /></head>
        <body>
          <img src="/img/pixel_gris.gif" />
          <img src="/img/product-large.webp?x=1" />
          <img src="/img/other.jpg" />
          <img src="/img/banner.png" />
          <img src="/img/not-an-image.pdf" />
        </body>
      </html>
    `;

    expect(page(html).image).toBe('https://shop.example.com/img/product-large.webp?x=1');
  });

  it('drops shop chrome and placeholder images', () => {
    const html = `
      <html>
        <head>
          <meta property="og:image" content="https://www.libreriaproteo.com/Images/Web/ie8-panel/warning_bar_0000_us.jpg" />
        </head>
        <body>
          <img src="https://www.libreriaproteo.com/portadas//veleta.JPG" />
          <img src="https://www.libreriaproteo.com/Documentos/Eventos/evento-2474.jpg" />
          <img src="https://static.cegal.es/imagenes/marcadas/9788484/978848421174.gif" />
          <img src="https://s.gr-assets.com/assets/facebook/goodreads_wide-e23f6858b6bf20dcaf8493237a214a0e.png" />
          <img src="https://shop.example.com/real-cover.jpg" />
        </body>
      </html>
    `;

    expect(page(html).image).toBe('https://shop.example.com/real-cover.jpg');
  });

  it('reads price and date fallbacks from meta tags', () => {
    const html = `
      <html>
        <head>
          <meta property="article:published_time" content="2023-01-02" />
          <meta property="og:price:amount" content="12.00" />
        </head>
      </html>
    `;

    expect(page(html)).toMatchObject({ published: '2023-01-02', price: '12.00' });
  });

  it('takes a product description from JSON-LD and strips its markup', () => {
    const html = `
      <script type="application/ld+json">
        { "@type": "Book", "description": "<p>A <strong>long</strong> description.</p>" }
      </script>
    `;

    expect(page(html).description).toBe('A long description.');
  });

  it('handles a brand given as a plain string', () => {
    const html = `
      <script type="application/ld+json">
        { "@type": "Product", "brand": "Plain Brand" }
      </script>
    `;

    expect(page(html).brand).toBe('Plain Brand');
  });

  it('picks the first product when JSON-LD has several entries', () => {
    const html = `
      <script type="application/ld+json">
        [
          { "@type": "Organization", "name": "Shop" },
          { "@type": ["Product", "Book"], "name": "The Product", "author": "Correct Author" }
        ]
      </script>
    `;

    expect(page(html).creators).toBe('Correct Author');
  });

  it('reads products from an @graph block', () => {
    const html = `
      <script type="application/ld+json">
        {
          "@graph": [
            { "@type": "Organization", "name": "Shop" },
            { "@type": "Product", "name": "Graph Product", "author": { "name": "Graph Author" } }
          ]
        }
      </script>
    `;

    expect(page(html).creators).toBe('Graph Author');
  });

  it('ignores broken JSON-LD blocks', () => {
    const html = `
      <script type="application/ld+json">{not json}</script>
      <script type="application/ld+json">"text"</script>
      <title>Fallback from title</title>
    `;

    expect(page(html).title).toBe('Fallback from title');
  });
});

describe('searchWeb', () => {
  function resultLink(url: string, title: string, snippet: string) {
    const wrapped = `https://duckduckgo.com/l/?uddg=${encodeURIComponent(url)}&rut=abc`;
    return `
      <a rel="nofollow" class="result__a" href="${wrapped}">${title}</a>
      <a class="result__snippet">${snippet}</a>
    `;
  }

  it('extracts, scores and sorts results by preferred host', async () => {
    mockFetch.mockResolvedValue(
      htmlResponse(`
        ${resultLink('https://www.example.com/one', 'One &amp; Only', 'First &hellip;')}
        ${resultLink('https://boardgamegeek.com/boardgame/1', 'BGG result', 'Second')}
        ${resultLink('https://www.amazon.com/dp/x', 'Amazon result', 'Third')}
      `),
    );

    const results = await searchWeb('8436607941569', [
      'boardgamegeek.com',
      'amazon.com',
    ]);

    expect(results.map((result) => result.host)).toEqual([
      'boardgamegeek.com',
      'amazon.com',
      'example.com',
    ]);
    expect(results[0]).toMatchObject({
      url: 'https://boardgamegeek.com/boardgame/1',
      title: 'BGG result',
      snippet: 'Second',
      score: 100,
    });
    expect(results[1].score).toBe(99);
    expect(results[2]).toMatchObject({
      title: 'One & Only',
      snippet: 'First …',
      score: 0,
    });
  });

  it('drops non-http links and malformed URLs', async () => {
    mockFetch.mockResolvedValue(
      htmlResponse(`
        <a class="result__a" href="javascript:alert(1)">Bad</a>
        <a class="result__a" href="https://ok.example.com/a">Good</a>
      `),
    );

    const results = await searchWeb('query', []);
    expect(results.map((result) => result.host)).toEqual(['ok.example.com']);
  });

  it('returns an empty list when the search page cannot be fetched', async () => {
    mockFetch.mockRejectedValue(new Error('offline'));
    expect(await searchWeb('query', [])).toEqual([]);
  });
});

describe('fetchText', () => {
  it('returns the response body for an OK response', async () => {
    mockFetch.mockResolvedValue(htmlResponse('hello'));
    expect(await fetchText('https://example.com', 1000)).toBe('hello');
    expect(mockFetch).toHaveBeenCalledWith(
      'https://example.com',
      expect.objectContaining({
        headers: expect.objectContaining({
          Accept: 'text/html,application/xhtml+xml',
        }),
      }),
    );
  });

  it('returns null for a non-OK response', async () => {
    mockFetch.mockResolvedValue(htmlResponse('missing', false, 404));
    expect(await fetchText('https://example.com')).toBeNull();
  });

  it('returns null when the request throws', async () => {
    mockFetch.mockRejectedValue(new Error('offline'));
    expect(await fetchText('https://example.com')).toBeNull();
  });

  it('merges extra headers', async () => {
    mockFetch.mockResolvedValue(htmlResponse('ok'));
    await fetchText('https://example.com', 1000, { Authorization: 'Bearer token' });
    expect(mockFetch.mock.calls[0][1].headers).toMatchObject({
      Authorization: 'Bearer token',
    });
  });
});

describe('fetchJson', () => {
  it('returns parsed JSON', async () => {
    mockFetch.mockResolvedValue(htmlResponse('{"ok":true}'));
    expect(await fetchJson('https://example.com')).toEqual({ ok: true });
  });

  it('returns null for HTTP errors, bad JSON and network errors', async () => {
    mockFetch.mockResolvedValueOnce(htmlResponse('{}', false, 500));
    expect(await fetchJson('https://example.com')).toBeNull();

    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: jest.fn(async () => {
        throw new Error('bad json');
      }),
    });
    expect(await fetchJson('https://example.com')).toBeNull();

    mockFetch.mockRejectedValueOnce(new Error('offline'));
    expect(await fetchJson('https://example.com')).toBeNull();
  });

  it('sends the JSON accept header plus extras', async () => {
    mockFetch.mockResolvedValue(htmlResponse('{}'));
    await fetchJson('https://example.com', 1000, { 'x-api-key': 'key' });
    expect(mockFetch.mock.calls[0][1].headers).toMatchObject({
      Accept: 'application/json',
      'x-api-key': 'key',
    });
  });
});
