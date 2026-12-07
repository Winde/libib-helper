import { extractShopHits, searchShops } from '../src/adapters/shopSearch';

const mockFetch = jest.fn();

function okText(body: string) {
  return {
    ok: true,
    status: 200,
    text: jest.fn(async () => body),
    json: jest.fn(async () => JSON.parse(body) as unknown),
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

function prestashopPage({
  isbn,
  reference,
  title,
  image,
  link,
}: {
  isbn: string;
  reference?: string;
  title: string;
  image: string;
  link: string;
}) {
  return `<html><body>
    <div id="js-product-list"><div class="products row">
      <article class="product-miniature js-product-miniature" data-id-product="1">
        <a href="${link}" class="thumbnail product-thumbnail">
          <img
            data-full-size-image-url="${image}"
            src="${image.replace('-large_default', '-home_default')}"
            alt="${title}"
          >
        </a>
        <p class="pl_reference">Referencia: <span>${reference ?? isbn}</span></p>
        <p class="product-title">${title}</p>
      </article>
    </div></div>
  </body></html>`;
}

function philibertPage({
  isbn,
  title,
  image,
}: {
  isbn: string;
  title: string;
  image: string;
}) {
  return `<html><body>
    <div class="product-card">
      <a href="https://www.philibertnet.com/en/book/${isbn}.html">
        <img class="product-card__thumb img-fluid" src="${image}" alt="" />
      </a>
      <p class="product-card__title">${title}</p>
    </div>
  </body></html>`;
}

beforeEach(() => {
  mockFetch.mockReset();
  globalThis.fetch = mockFetch as unknown as typeof fetch;
});

describe('extractShopHits', () => {
  it('reads the full-size image, product link and title from a PrestaShop card', () => {
    const html = prestashopPage({
      isbn: '8436625615992',
      title: 'Vileborn - libro básico',
      image: 'https://quinto-elemento.es/67664-large_default/vileborn-libro-basico.jpg',
      link: 'https://quinto-elemento.es/es/vileborn/55501-vileborn-libro-basico.html',
    });

    expect(
      extractShopHits(html, 'https://quinto-elemento.es/es/busqueda?s=8436625615992')[0],
    ).toMatchObject({
      url: 'https://quinto-elemento.es/es/vileborn/55501-vileborn-libro-basico.html',
      title: 'Vileborn - libro básico',
      image: 'https://quinto-elemento.es/67664-large_default/vileborn-libro-basico.jpg',
      text: expect.stringContaining('8436625615992'),
    });
  });

  it('reads a Philibert product card whose filename carries the ISBN', () => {
    const html = philibertPage({
      isbn: '9781787890091',
      title: 'The Laundry Roleplaying Game: Operative Handbook',
      image:
        'https://cdn1.philibertnet.com/867760-large_default/the-laundry-roleplaying-game-operative-s-handbook-9781787890091.jpg',
    });

    expect(
      extractShopHits(html, 'https://www.philibertnet.com/en/search?search_query=9781787890091')[0],
    ).toMatchObject({
      image:
        'https://cdn1.philibertnet.com/867760-large_default/the-laundry-roleplaying-game-operative-s-handbook-9781787890091.jpg',
      title: expect.stringContaining('laundry'),
    });
  });

  it('ignores menu, payment and theme images that are not product cards', () => {
    const html = `<html><body>
      <img src="https://quinto-elemento.es/img/l/1.jpg" />
      <img src="https://shop.example.com/modules/payment/visa.png" />
      <img src="https://shop.example.com/themes/theme/logo.png" />
    </body></html>`;

    expect(extractShopHits(html, 'https://shop.example.com/search')).toEqual([]);
  });
});

function prestashopJson({
  name,
  reference,
  image,
  link,
}: {
  name: string;
  reference: string;
  image: string;
  link: string;
}) {
  return JSON.stringify({
    products: [
      {
        name,
        reference,
        canonical_url: link,
        url: link,
        cover: { large: { url: image } },
      },
    ],
  });
}

describe('searchShops', () => {
  it('finds a shop cover from the AJAX result even when the rendered page says no products', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('kartele33.es') && value.includes('ajax=1')) {
        return okText(
          prestashopJson({
            name: 'EXALTADO',
            reference: 'LFEX001',
            image: 'https://www.kartele33.es/1985-large_default/exaltado.jpg',
            link: 'https://www.kartele33.es/juegos-de-rol/3978-exaltado.html',
          }),
        );
      }
      if (value.includes('quinto-elemento.es') && value.includes('ajax=1')) {
        return okText(
          prestashopJson({
            name: 'Vileborn - libro básico',
            reference: '8436625615992',
            image: 'https://quinto-elemento.es/67664-large_default/vileborn-libro-basico.jpg',
            link: 'https://quinto-elemento.es/es/vileborn/55501-vileborn-libro-basico.html',
          }),
        );
      }
      return notFound();
    });

    const hits = await searchShops('8436625615992', 'Vileborn - Libro básico');

    expect(hits).toEqual([
      expect.objectContaining({
        host: 'quinto-elemento.es',
        image: 'https://quinto-elemento.es/67664-large_default/vileborn-libro-basico.jpg',
      }),
    ]);
  });

  it('does not accept unrelated AJAX products from a no-result search', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes('kartele33.es') && String(url).includes('ajax=1')) {
        return okText(
          prestashopJson({
            name: 'EXALTADO',
            reference: 'LFEX001',
            image: 'https://www.kartele33.es/1985-large_default/exaltado.jpg',
            link: 'https://www.kartele33.es/juegos-de-rol/3978-exaltado.html',
          }),
        );
      }
      return notFound();
    });

    expect(await searchShops('8436625615992', 'Vileborn - Libro básico')).toEqual([]);
  });

  it('matches a publisher product by title and reference from the AJAX result', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      const value = String(url);
      if (value.includes('nosolorol.com') && value.includes('ajax=1')) {
        return okText(
          prestashopJson({
            name: 'Mago: La Ascensión 20º aniversario (papel)',
            reference: 'RN034',
            image:
              'https://www.nosolorol.com/4665-large_default/mago-la-ascension-20-aniversario-papel.jpg',
            link: 'https://www.nosolorol.com/mago-la-ascension-m20/mago-la-ascension-20-aniversario-papel',
          }),
        );
      }
      return notFound();
    });

    const hits = await searchShops(
      '9788417379339',
      'Mago: La ascensión edición 20 aniversario (Deluxe)',
    );

    expect(hits).toEqual([
      expect.objectContaining({
        host: 'nosolorol.com',
        title: 'Mago: La Ascensión 20º aniversario (papel)',
      }),
    ]);
  });

  it('does not accept an unrelated RPG product that shares only generic words', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes('philibertnet.com')) {
        return okText(
          philibertPage({
            isbn: '9781957311043',
            title: 'Hunter: The Reckoning 5th Edition Role-playing Game Character Journal',
            image:
              'https://cdn1.philibertnet.com/575115-large_default/hunter-the-reckoning-5th-edition-roleplaying-game-character-journal-9781957311043.jpg',
          }),
        );
      }
      return notFound();
    });

    expect(
      await searchShops(
        '9781957311081',
        'Vampire: the Masquerade 5th Edition Roleplaying Game Chicago by Night',
      ),
    ).toEqual([]);
  });

  it('accepts a Philibert card whose image filename proves the ISBN', async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes('philibertnet.com')) {
        return okText(
          philibertPage({
            isbn: '9781787890091',
            title: 'The Laundry Roleplaying Game: Operative Handbook',
            image:
              'https://cdn1.philibertnet.com/867760-large_default/the-laundry-roleplaying-game-operative-s-handbook-9781787890091.jpg',
          }),
        );
      }
      return notFound();
    });

    const hits = await searchShops('9781787890091', 'Laundry Operatives Handbook the');

    expect(hits).toEqual([
      expect.objectContaining({
        host: 'philibertnet.com',
        image: expect.stringContaining('9781787890091'),
      }),
    ]);
  });
});
