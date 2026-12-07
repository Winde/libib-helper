import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { decode as decodeJpeg } from 'jpeg-js';
import { Image } from 'react-native';
import { candidatePrior, rankCoverCandidates } from './adapters/covers';
import {
  analyzeCover,
  clamp,
  imageHasAlpha,
  type CoverAnalysis,
  type CoverCrop,
} from './coverAnalysis';
import type { CoverCandidate } from './adapters/types';
import type { CoverFile } from './libib';

const THUMB_SIZE = 96;
const DEFAULT_TIMEOUT_MS = 4500;
const DEFAULT_MIN_IMPROVEMENT = 8;

export type { CoverAnalysis, CoverCrop } from './coverAnalysis';

export interface CoverChoice {
  url: string;
  score: number;
  /** A local, cropped/normalized file ready to upload. */
  cover?: CoverFile;
  /** The current image is a banner/UI strip, not a cover; clear it. */
  remove?: boolean;
  analysis: CoverAnalysis;
}

interface ScoredCandidate {
  candidate: CoverCandidate;
  file: File;
  analysis: CoverAnalysis;
  hasAlpha: boolean;
}

function isBanner(analysis: CoverAnalysis): boolean {
  return analysis.aspect > 2.5 || analysis.aspect < 0.35;
}

function isJunkCover(analysis: CoverAnalysis): boolean {
  return isBanner(analysis) || analysis.score < 30;
}

function extensionFor(url: string): string {
  const match = url.match(/\.(jpe?g|png|webp|gif|avif)(?:\?|$)/i);
  return (match?.[1] ?? 'jpg').toLowerCase().replace('jpeg', 'jpg');
}

async function downloadCandidate(
  candidate: CoverCandidate,
  timeoutMs: number,
): Promise<File | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const destination = new File(
      Paths.cache,
      `libib-cover-score-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extensionFor(candidate.url)}`,
    );
    return await File.downloadFileAsync(candidate.url, destination, {
      signal: controller.signal,
      idempotent: true,
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fileHasAlpha(file: File): Promise<boolean> {
  try {
    // Only the header is needed; File.bytes() is the simplest API available
    // on every SDK 58 platform and cover files are a few megabytes at most.
    const bytes = await file.bytes();
    return imageHasAlpha(bytes.subarray(0, 512));
  } catch {
    return false;
  }
}

async function analyzeImage(
  uri: string,
  fileBytes = 0,
  sourceHasAlpha = false,
): Promise<CoverAnalysis | null> {
  try {
    const loaded = await ImageManipulator.manipulate(uri, {
      maxWidth: THUMB_SIZE,
      maxHeight: THUMB_SIZE,
    }).renderAsync();
    const thumb = await loaded.saveAsync({
      format: SaveFormat.JPEG,
      compress: 0.9,
    });
    const bytes = await new File(thumb.uri).bytes();
    const decoded = decodeJpeg(bytes, {
      useTArray: true,
      formatAsRGBA: true,
    });
    return analyzeCover(
      decoded.data,
      decoded.width,
      decoded.height,
      fileBytes,
      sourceHasAlpha,
    );
  } catch {
    return null;
  }
}

async function scoreCandidate(
  candidate: CoverCandidate,
  timeoutMs: number,
): Promise<ScoredCandidate | null> {
  const file = await downloadCandidate(candidate, timeoutMs);
  if (!file) return null;
  const hasAlpha = await fileHasAlpha(file);
  const analysis = await analyzeImage(file.uri, file.size, hasAlpha);
  return analysis ? { candidate, file, analysis, hasAlpha } : null;
}

function normalizedToPixels(
  crop: CoverCrop,
  width: number,
  height: number,
): { originX: number; originY: number; width: number; height: number } {
  const originX = clamp(Math.round(crop.x * width), 0, Math.max(0, width - 2));
  const originY = clamp(Math.round(crop.y * height), 0, Math.max(0, height - 2));
  return {
    originX,
    originY,
    width: clamp(Math.round(crop.width * width), 2, width - originX),
    height: clamp(Math.round(crop.height * height), 2, height - originY),
  };
}

async function imageSize(uri: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      () => resolve(null),
    );
  });
}

function coverFileName(name: string, hasAlpha: boolean): string {
  const extension = hasAlpha ? 'png' : 'jpg';
  const base = name.replace(/\.[a-z0-9]+$/i, '');
  return `${base}.${extension}`;
}

async function materializeCover(
  uri: string,
  analysis: CoverAnalysis,
  name = `libib-cover-${Date.now()}.jpg`,
  hasAlpha = false,
  cropOverride?: CoverCrop,
): Promise<CoverFile | undefined> {
  const format = hasAlpha ? SaveFormat.PNG : SaveFormat.JPEG;
  const type = hasAlpha ? 'image/png' : 'image/jpeg';
  const fileName = coverFileName(name, hasAlpha);
  const crop = cropOverride ?? analysis.crop;
  try {
    const loaded = await ImageManipulator.manipulate(uri, {
      maxWidth: 1600,
      maxHeight: 1600,
    }).renderAsync();

    let rendered;
    if (crop) {
      const context = ImageManipulator.manipulate(loaded);
      context.crop(normalizedToPixels(crop, loaded.width, loaded.height));
      rendered = await context.renderAsync();
    } else {
      rendered = loaded;
    }

    const saved = await rendered.saveAsync({ format, compress: 0.92 });
    return {
      uri: saved.uri,
      name: fileName,
      type,
    };
  } catch {
    // Fall back to cropping the original file when the native ref cannot be
    // reused by a second context.
    if (!crop) return undefined;
    try {
      const size = await imageSize(uri);
      if (!size) return undefined;
      const context = ImageManipulator.manipulate(uri);
      context.crop(normalizedToPixels(crop, size.width, size.height));
      const rendered = await context.renderAsync();
      const saved = await rendered.saveAsync({ format, compress: 0.92 });
      return {
        uri: saved.uri,
        name: fileName,
        type,
      };
    } catch {
      return undefined;
    }
  }
}

/**
 * Applies a user-drawn crop to the original image. The result is a local file
 * ready to upload, with the same naming/alpha rules as the automatic crop.
 */
export async function cropCover(
  uri: string,
  crop: CoverCrop,
  options: { name?: string; hasAlpha?: boolean } = {},
): Promise<CoverFile | undefined> {
  return materializeCover(
    uri,
    {
      // Only the crop is consulted; the placeholder analysis keeps the helper
      // signature honest without inventing measurements for the manual box.
      score: 0,
      fullBleed: false,
      flat: false,
      transparent: false,
      width: 0,
      height: 0,
      background: [0, 0, 0],
      bbox: { x: 0, y: 0, width: 1, height: 1 },
      crop,
      fill: 1,
      straight: 1,
      cornerMin: 1,
      aspect: 1,
      margins: { left: 0, right: 0, top: 0, bottom: 0 },
    },
    options.name ?? `libib-cover-${Date.now()}.jpg`,
    options.hasAlpha ?? false,
    crop,
  );
}

export interface CoverCandidateReview {
  url: string;
  source: string;
  /** The silhouette score plus the provider's ordering prior. */
  score: number;
  analysis: CoverAnalysis;
  /** A local, auto-cropped file ready to upload. */
  cover?: CoverFile;
  /** The local crop when available, otherwise the provider's original. */
  previewUrl: string;
  /** The downloaded original, used as the source of a manual crop. */
  sourceUri?: string;
  hasAlpha?: boolean;
  current: boolean;
}

export interface LocalCoverReview {
  cover: CoverFile;
  previewUrl: string;
  /** The picked/captured original, used as the source of a manual crop. */
  sourceUri: string;
  hasAlpha: boolean;
  analysis: CoverAnalysis;
  score: number;
}

/**
 * Scores every candidate a picker should offer, not just the winner. Each
 * review carries a local auto-cropped preview so the user can see the final
 * cover before replacing the item's image.
 */
export async function reviewCoverCandidates(
  candidates: CoverCandidate[] | undefined,
  options: {
    defaultUrl?: string;
    timeoutMs?: number;
    maxCandidates?: number;
    onReview?: (review: CoverCandidateReview) => void;
  } = {},
): Promise<CoverCandidateReview[]> {
  const ranked = rankCoverCandidates(candidates, options.defaultUrl, options.maxCandidates ?? 8);
  if (!ranked.length) return [];

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const reviews = (
    await Promise.all(
      ranked.map(async (candidate) => {
        const scored = await scoreCandidate(candidate, timeoutMs);
        if (!scored) return null;

        const cover = await materializeCover(
          scored.file.uri,
          scored.analysis,
          undefined,
          scored.hasAlpha,
        );
        const review: CoverCandidateReview = {
          url: candidate.url,
          source: candidate.source,
          score: scored.analysis.score + candidatePrior(candidate),
          analysis: scored.analysis,
          cover,
          previewUrl: cover?.uri ?? candidate.url,
          sourceUri: scored.file.uri,
          hasAlpha: scored.hasAlpha,
          current: candidate.url === options.defaultUrl,
        };
        options.onReview?.(review);
        return review;
      }),
    )
  ).filter((review): review is CoverCandidateReview => review !== null);

  return reviews.sort(
    (a, b) => Number(b.current) - Number(a.current) || b.score - a.score,
  );
}

/**
 * Analyzes and auto-crops an image from the device (library or camera) so the
 * picker can preview and upload the same result it shows.
 */
export async function prepareLocalCover(
  uri: string,
  options: { fileSize?: number; name?: string; type?: string } = {},
): Promise<LocalCoverReview | null> {
  let hasAlpha = false;
  try {
    hasAlpha = await fileHasAlpha(new File(uri));
  } catch {
    // Non-file URIs (for example a photo picker's ph:// asset) still work.
  }
  const analysis = await analyzeImage(uri, options.fileSize ?? 0, hasAlpha);
  if (!analysis) return null;

  const cover = await materializeCover(
    uri,
    analysis,
    options.name ?? `libib-cover-${Date.now()}.jpg`,
    hasAlpha,
  );
  if (!cover) return null;

  return {
    cover,
    previewUrl: cover.uri,
    sourceUri: uri,
    hasAlpha,
    analysis,
    score: analysis.score,
  };
}

/**
 * Applies the cover-quality heuristics to a set of already scored reviews.
 * Returns the best replacement, a removal instruction for a junk current
 * image, or null when the current cover should stay as it is.
 */
export function chooseCoverFromReviews(
  reviews: CoverCandidateReview[],
  options: { defaultUrl?: string; minImprovement?: number } = {},
): CoverChoice | null {
  if (!reviews.length) return null;

  const best = [...reviews].sort((a, b) => b.score - a.score)[0];
  const current = reviews.find((review) => review.url === options.defaultUrl);
  const minImprovement = options.minImprovement ?? DEFAULT_MIN_IMPROVEMENT;

  const bestIsJunk = isJunkCover(best.analysis);
  const currentIsJunk = Boolean(current && isJunkCover(current.analysis));
  if (best.score < 55) {
    // No usable current cover either: do not fall back to a banner, an ad or
    // a site placeholder just because it is the only image a provider had.
    if (bestIsJunk && (!current || currentIsJunk || best.url === options.defaultUrl)) {
      return {
        url: '',
        score: best.score,
        remove: true,
        analysis: best.analysis,
      };
    }
    // A real (if poor) cover still beats a banner/UI image; otherwise keep the
    // current image.
    if (!(currentIsJunk && !bestIsJunk)) return null;
  }
  if (current && best !== current && best.score < current.score + minImprovement) {
    return null;
  }

  // Nothing to do when the current image already wins and needs no crop.
  if (best.url === options.defaultUrl && !best.analysis.crop) return null;

  return {
    url: best.url,
    score: best.score,
    cover: best.cover,
    analysis: best.analysis,
  };
}

/**
 * Downloads a few candidates, scores their silhouette and returns a new cover
 * only when it is clearly better than the current one. Intended to run after
 * the review form is already visible.
 */
export async function chooseBestCover(
  candidates: CoverCandidate[] | undefined,
  options: {
    defaultUrl?: string;
    timeoutMs?: number;
    minImprovement?: number;
    maxCandidates?: number;
  } = {},
): Promise<CoverChoice | null> {
  const reviews = await reviewCoverCandidates(candidates, {
    defaultUrl: options.defaultUrl,
    timeoutMs: options.timeoutMs,
    maxCandidates: options.maxCandidates ?? 5,
  });
  return chooseCoverFromReviews(reviews, options);
}
