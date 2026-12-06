import { amazonCoverUrl, amazonProductUrl } from '../src/adapters/amazon';

describe('amazonCoverUrl', () => {
  it('upgrades the mobile landing image to the large master', () => {
    const html = `
      <script>
        "landingImageUrl":"https://m.media-amazon.com/images/I/91j4KRCRw8L._AC_UF350,350_QL50_.jpg"
      </script>
    `;

    expect(amazonCoverUrl(html)).toBe(
      'https://m.media-amazon.com/images/I/91j4KRCRw8L._AC_SL1500_.jpg',
    );
  });

  it('reads the first product image from the desktop colorImages JSON', () => {
    const html = `
      <script>
        'colorImages': { 'initial': A.$.parseJSON('[{"hiRes":"https://m.media-amazon.com/images/I/81kFhLLWFTL._AC_SL1500_.jpg","thumb":"https://m.media-amazon.com/images/I/31abc.jpg"},{"hiRes":"https://m.media-amazon.com/images/I/91j4KRCRw8L._AC_SL1500_.jpg"}]') }
      </script>
    `;

    expect(amazonCoverUrl(html)).toBe(
      'https://m.media-amazon.com/images/I/81kFhLLWFTL._AC_SL1500_.jpg',
    );
  });

  it('keeps the PNG extension of a transparent product image', () => {
    const html = `"landingImageUrl":"https://m.media-amazon.com/images/I/21DX0E62GJL.png"`;

    expect(amazonCoverUrl(html)).toBe(
      'https://m.media-amazon.com/images/I/21DX0E62GJL._AC_SL1500_.png',
    );
  });

  it('ignores site chrome and unrelated images', () => {
    const html = `
      <img src="https://m.media-amazon.com/images/G/01/omaha/images/yoda/flyout_72dpi.png" />
      <img src="https://m.media-amazon.com/images/I/41mrkPcyPwL.js" />
      <img src="https://example.com/images/I/91j4KRCRw8L.jpg" />
    `;

    expect(amazonCoverUrl(html)).toBeUndefined();
  });

  it('builds the ISBN-10 product URL', () => {
    expect(amazonProductUrl('0786970111')).toBe('https://www.amazon.com/dp/0786970111');
  });
});
