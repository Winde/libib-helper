import {
  devirProductUrlFromHtml,
  devirSearchUrl,
  isDevirHost,
  isDevirPublisher,
  preferRetailerCover,
  retailerPageCoverUrls,
  retailerUrlPrior,
} from '../src/adapters/retailerCovers';

const devirPage = {
  image:
    'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-components1.jpg',
  images: [
    'https://deviramericas.com/wp-content/uploads/dva-og/p-40497.jpg',
    'https://deviramericas.com/wp-content/uploads/dva-thumbs/40497-480.webp',
    'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-components1.jpg',
    'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-components2.jpg',
    'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-frontflat.jpg',
    'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-backflat.jpg',
  ],
};

describe('retailer cover rules', () => {
  it('matches Devir hosts only', () => {
    expect(isDevirHost('deviramericas.com')).toBe(true);
    expect(isDevirHost('www.deviramericas.com')).toBe(true);
    expect(isDevirHost('devir.es')).toBe(true);
    expect(isDevirHost('notdevir.com')).toBe(false);
    expect(isDevirHost('tablerum.com')).toBe(false);
  });

  it('scopes the publisher lookup and direct URL construction to Devir', () => {
    expect(isDevirPublisher('Devir')).toBe(true);
    expect(isDevirPublisher('Devir Ibérica')).toBe(true);
    expect(isDevirPublisher('Asmodee')).toBe(false);
    expect(preferRetailerCover('deviramericas.com')).toBe(true);
    expect(preferRetailerCover('tablerum.com')).toBe(false);
    expect(devirSearchUrl('8436607941569')).toContain(
      'https://deviramericas.com/?s=8436607941569&post_type=product',
    );
    expect(
      devirProductUrlFromHtml(
        '<a href="https://deviramericas.com/product/quest/">Quest</a>',
      ),
    ).toBe('https://deviramericas.com/product/quest/');
    expect(devirProductUrlFromHtml('<html>no product</html>')).toBeUndefined();
  });

  it('uses Devir frontflat and ignores its back, components and social banner', () => {
    const urls = retailerPageCoverUrls('deviramericas.com', devirPage);

    expect(urls).toEqual([
      'https://devirinvestments.s3.eu-west-1.amazonaws.com/img/catalog/product/8436607941569-1200-frontflat.jpg',
    ]);
  });

  it('applies Devir URL knowledge only to Devir', () => {
    expect(retailerUrlPrior('deviramericas.com', 'https://x/frontflat.jpg')).toBeGreaterThan(0);
    expect(retailerUrlPrior('deviramericas.com', 'https://x/backflat.jpg')).toBeLessThan(0);
    expect(retailerUrlPrior('tablerum.com', 'https://x/frontflat.jpg')).toBe(0);
    expect(retailerUrlPrior('tablerum.com', 'https://x/backflat.jpg')).toBe(0);
  });

  it('takes only the primary and first two gallery images from generic shops', () => {
    const page = {
      image: 'https://shop.example.com/primary.jpg',
      images: [
        'https://shop.example.com/primary.jpg',
        'https://shop.example.com/alt.jpg',
        'https://shop.example.com/back.jpg',
        'https://shop.example.com/frontflat.jpg',
      ],
    };

    expect(retailerPageCoverUrls('shop.example.com', page)).toEqual([
      'https://shop.example.com/primary.jpg',
      'https://shop.example.com/alt.jpg',
    ]);
  });

  it('does not apply Devir front/back semantics to a generic shop', () => {
    const page = {
      image: 'https://shop.example.com/backflat.jpg',
      images: ['https://shop.example.com/backflat.jpg', 'https://shop.example.com/frontflat.jpg'],
    };

    // The generic rule keeps both; the pixel scorer decides. It does not know
    // that this shop happens to use Devir-like filenames.
    expect(retailerPageCoverUrls('shop.example.com', page)).toEqual([
      'https://shop.example.com/backflat.jpg',
      'https://shop.example.com/frontflat.jpg',
    ]);
  });
});
