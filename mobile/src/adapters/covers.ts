import type { CoverCandidate } from './types';

const JUNK_HINT = /(logo|icon|sprite|placeholder|pixel_gris|banner|favicon|blank_box)/i;
const THUMB_HINT = /(thumb|small|200x150|346x346|_ss|_sl)/i;
const LARGE_HINT = /(large|grande|full|1200|1000|800)/i;
const BGG_IMAGE_ID = /cf\.geekdo-images\.com\/.*?\/pic(\d+)\.(?:jpe?g|png|webp|gif|avif)(?:\?|$)/i;

export type CandidatePrior = (url: string, position: number) => number;

export function coverCandidate(
  url: string | undefined,
  source: string,
  position: number,
  prior?: number,
): CoverCandidate | undefined {
  if (!url || !/^https?:\/\//i.test(url)) return undefined;
  return { url, source, position, prior };
}

export function candidatesFromUrls(
  urls: (string | undefined)[] | undefined,
  source: string,
  priorFor?: CandidatePrior,
): CoverCandidate[] {
  if (!urls?.length) return [];
  const seen = new Set<string>();
  const candidates: CoverCandidate[] = [];
  urls.forEach((url, index) => {
    const candidate = coverCandidate(url, source, index, priorFor?.(url ?? '', index));
    if (!candidate || seen.has(candidate.url)) return;
    seen.add(candidate.url);
    candidates.push(candidate);
  });
  return candidates;
}

function imageKey(url: string): string {
  const pic = url.match(BGG_IMAGE_ID)?.[1];
  return pic ? `bgg:${pic}` : url;
}

/**
 * BGG serves the same picture id at several signed sizes. When two providers
 * expose the same picture, keep the master instead of the 200x150 thumbnail.
 */
function candidateStrength(candidate: CoverCandidate): number {
  const url = candidate.url;
  let quality = candidate.prior ?? 0;
  if (/__original|\/0x0\/|filters:format\(jpe?g\)/i.test(url)) quality += 12;
  if (/__small|\/fit-in\/|200x150/i.test(url)) quality -= 6;
  return quality;
}

export function mergeCoverCandidates(
  ...groups: (CoverCandidate[] | undefined)[]
): CoverCandidate[] {
  const seenUrls = new Set<string>();
  const indexByImage = new Map<string, number>();
  const merged: CoverCandidate[] = [];
  for (const group of groups) {
    for (const candidate of group ?? []) {
      if (!candidate?.url || seenUrls.has(candidate.url)) continue;
      seenUrls.add(candidate.url);

      const key = imageKey(candidate.url);
      const existingIndex = indexByImage.get(key);
      if (existingIndex !== undefined && key !== candidate.url) {
        if (candidateStrength(candidate) > candidateStrength(merged[existingIndex])) {
          merged[existingIndex] = candidate;
        }
        continue;
      }

      indexByImage.set(key, merged.length);
      merged.push(candidate);
    }
  }
  return merged;
}

/**
 * Generic, provider-agnostic ordering hints. Anything that depends on a
 * particular site's naming (for example Devir's "-frontflat") is attached to
 * the candidate by that provider's adapter as `prior`.
 */
export function candidatePrior(candidate: CoverCandidate): number {
  const url = candidate.url.toLowerCase();
  let prior = candidate.prior ?? 0;

  if (JUNK_HINT.test(url)) prior -= 40;
  if (THUMB_HINT.test(url)) prior -= 8;
  if (LARGE_HINT.test(url)) prior += 3;

  // The first product image is normally the front. Later gallery images are
  // often a back cover, components or another language.
  if (candidate.position === 0) prior += 8;
  else if (candidate.position === 1) prior += 2;
  else if (candidate.position === 2) prior -= 6;
  else if (candidate.position !== undefined) prior -= 28;

  return prior;
}

/**
 * Keeps the most promising few URLs. The current cover is always included so
 * the scorer can compare it against the alternatives.
 */
export function rankCoverCandidates(
  candidates: CoverCandidate[] | undefined,
  defaultUrl?: string,
  limit = 5,
): CoverCandidate[] {
  const seen = new Set<string>();
  const ranked = (candidates ?? [])
    .filter((candidate) => candidate?.url && /^https?:\/\//i.test(candidate.url))
    .filter((candidate) => {
      if (seen.has(candidate.url)) return false;
      seen.add(candidate.url);
      return true;
    })
    .map((candidate, index) => ({ candidate, prior: candidatePrior(candidate), index }))
    .sort((a, b) => b.prior - a.prior || a.index - b.index)
    .map(({ candidate }) => candidate);

  if (defaultUrl && !ranked.some((candidate) => candidate.url === defaultUrl)) {
    const current = coverCandidate(defaultUrl, 'current', 0);
    if (current) {
      if (ranked.length >= limit) ranked.pop();
      ranked.push(current);
    }
  }

  return ranked.slice(0, limit);
}
