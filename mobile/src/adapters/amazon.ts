const AMAZON_IMAGE_PATH = /\/images\/I\/([A-Za-z0-9+_-]+)(?:\.[A-Za-z0-9_,+-]+)?\.(jpe?g|png|webp|gif)/i;

function decodeAmp(value: string): string {
  return value.replace(/&amp;/g, '&');
}

function largeAmazonImage(url: string): string | undefined {
  const decoded = decodeAmp(url);
  let hostname = '';
  try {
    hostname = new URL(decoded).hostname;
  } catch {
    return undefined;
  }
  if (!/(^|\.)(?:media-amazon\.com|ssl-images-amazon\.com|amazon\.com)$/i.test(hostname)) {
    return undefined;
  }

  const match = decoded.match(AMAZON_IMAGE_PATH);
  if (!match) return undefined;
  const extension = match[2].toLowerCase().replace('jpeg', 'jpg');
  return `https://m.media-amazon.com/images/I/${match[1]}._AC_SL1500_.${extension}`;
}

function firstMatch(html: string, pattern: RegExp): string | undefined {
  return html.match(pattern)?.[1];
}

/**
 * Amazon's product page carries its main image in `landingImageUrl` on the
 * mobile layout and in the `colorImages` JSON (`hiRes`) on the desktop one.
 * The URL is upgraded to the 1500px master so the picker does not upload a
 * 350px thumbnail. Only product image paths (`/images/I/`) are accepted, so
 * site sprites, badges and recommendation images are ignored.
 */
export function amazonCoverUrl(html: string): string | undefined {
  const candidates = [
    firstMatch(html, /"landingImageUrl"\s*:\s*"([^"]+)"/),
    firstMatch(html, /"hiRes"\s*:\s*"([^"]+)"/),
    firstMatch(html, /"mainUrl"\s*:\s*"([^"]+)"/),
    firstMatch(html, /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i),
    firstMatch(html, /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i),
  ];

  for (const raw of candidates) {
    if (!raw) continue;
    const url = largeAmazonImage(raw);
    if (url) return url;
  }
  return undefined;
}

export function amazonProductUrl(isbn10: string): string {
  return `https://www.amazon.com/dp/${encodeURIComponent(isbn10)}`;
}
