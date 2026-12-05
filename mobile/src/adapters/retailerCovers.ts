/**
 * Site-specific cover rules. The generic candidate collector knows nothing
 * about a shop's file naming; each rule here is scoped to the host that uses
 * it, so Devir's "-frontflat" convention never leaks into other retailers.
 */

const GENERIC_JUNK = /(logo|icon|sprite|placeholder|pixel_gris|favicon)/i;

const DEVIR_FRONT =
  /(frontflat|front[-_ ]?cover|cover[-_ ]?front|frontal|(^|[^a-z])front([^a-z]|$))/i;
const DEVIR_BACK =
  /(backflat|back[-_ ]?cover|cover[-_ ]?back|trasera|reverso|dorso)/i;
const DEVIR_COMPONENTS = /(components|contents|spread)/i;
const DEVIR_3D = /(face3d|3d|packshot)/i;
const DEVIR_BANNER = /(dva-og|banner|social)/i;

export interface CoverPage {
  image?: string;
  images?: string[];
}

function unique(urls: string[]): string[] {
  return urls.filter((url, index) => urls.indexOf(url) === index);
}

export function isDevirPublisher(value: string): boolean {
  return /\bdevir\b/i.test(value);
}

export function devirSearchUrl(code: string): string {
  return `https://deviramericas.com/?s=${encodeURIComponent(code)}&post_type=product`;
}

export function devirProductUrlFromHtml(html: string): string | undefined {
  const match = html.match(/https:\/\/deviramericas\.com\/product\/[^"'\s<>]+/i);
  return match?.[0]?.replace(/&amp;/g, '&');
}

export function isDevirHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/^www\./, '');
  return (
    normalized === 'deviramericas.com' ||
    normalized.endsWith('.deviramericas.com') ||
    normalized === 'devir.es' ||
    normalized.endsWith('.devir.es') ||
    normalized === 'devir.com' ||
    normalized.endsWith('.devir.com')
  );
}

function genericPageCoverUrls(page: CoverPage, limit: number): string[] {
  const list = page.images?.length ? page.images : [];
  const primary = page.image ? [page.image] : [];
  return unique([...primary, ...list.slice(0, 2)])
    .filter((url) => /^https?:\/\//i.test(url) && !GENERIC_JUNK.test(url))
    .slice(0, limit);
}

function devirPageCoverUrls(page: CoverPage, limit: number): string[] {
  const fronts = (page.images ?? [])
    .filter((url) => /^https?:\/\//i.test(url))
    .filter(
      (url) =>
        DEVIR_FRONT.test(url) &&
        !DEVIR_BACK.test(url) &&
        !DEVIR_COMPONENTS.test(url) &&
        !DEVIR_BANNER.test(url),
    );
  return unique(fronts).slice(0, limit);
}

/** A publisher's explicit front image is authoritative over a shop render. */
export function preferRetailerCover(host: string): boolean {
  return isDevirHost(host);
}

/**
 * One image per page's primary + a couple of gallery images. The pixel
 * scorer decides which is a cover; this function only avoids obviously
 * irrelevant images.
 */
export function retailerPageCoverUrls(
  host: string,
  page: CoverPage,
  limit = 4,
): string[] {
  return isDevirHost(host)
    ? devirPageCoverUrls(page, limit)
    : genericPageCoverUrls(page, limit);
}

/**
 * Extra priority for URL names whose meaning is known for this host. Position
 * and thumbnail/size hints stay in the generic ranker.
 */
export function retailerUrlPrior(host: string, url: string): number {
  if (!isDevirHost(host)) return 0;

  let prior = 0;
  if (DEVIR_FRONT.test(url)) prior += 12;
  if (DEVIR_BACK.test(url)) prior -= 45;
  if (DEVIR_COMPONENTS.test(url)) prior -= 25;
  if (DEVIR_3D.test(url)) prior -= 10;
  if (DEVIR_BANNER.test(url)) prior -= 20;
  return prior;
}
