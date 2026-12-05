import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { decode as decodeJpeg } from 'jpeg-js';
import { Image } from 'react-native';
import { candidatePrior, rankCoverCandidates } from './adapters/covers';
import {
  analyzeCover,
  clamp,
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

async function scoreCandidate(
  candidate: CoverCandidate,
  timeoutMs: number,
): Promise<ScoredCandidate | null> {
  const file = await downloadCandidate(candidate, timeoutMs);
  if (!file) return null;
  try {
    const loaded = await ImageManipulator.manipulate(file.uri, {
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
    const analysis = analyzeCover(decoded.data, decoded.width, decoded.height, file.size);
    return { candidate, file, analysis };
  } catch {
    return null;
  }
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

async function materializeCover(
  file: File,
  analysis: CoverAnalysis,
): Promise<CoverFile | undefined> {
  try {
    const loaded = await ImageManipulator.manipulate(file.uri, {
      maxWidth: 1600,
      maxHeight: 1600,
    }).renderAsync();

    let rendered;
    if (analysis.crop) {
      const context = ImageManipulator.manipulate(loaded);
      context.crop(normalizedToPixels(analysis.crop, loaded.width, loaded.height));
      rendered = await context.renderAsync();
    } else {
      rendered = loaded;
    }

    const saved = await rendered.saveAsync({
      format: SaveFormat.JPEG,
      compress: 0.92,
    });
    return {
      uri: saved.uri,
      name: `libib-cover-${Date.now()}.jpg`,
      type: 'image/jpeg',
    };
  } catch {
    // Fall back to cropping the original file when the native ref cannot be
    // reused by a second context.
    if (!analysis.crop) return undefined;
    try {
      const size = await imageSize(file.uri);
      if (!size) return undefined;
      const context = ImageManipulator.manipulate(file.uri);
      context.crop(normalizedToPixels(analysis.crop, size.width, size.height));
      const rendered = await context.renderAsync();
      const saved = await rendered.saveAsync({
        format: SaveFormat.JPEG,
        compress: 0.92,
      });
      return {
        uri: saved.uri,
        name: `libib-cover-${Date.now()}.jpg`,
        type: 'image/jpeg',
      };
    } catch {
      return undefined;
    }
  }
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
  const ranked = rankCoverCandidates(candidates, options.defaultUrl, options.maxCandidates ?? 5);
  if (!ranked.length) return null;

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const scored = (
    await Promise.all(
      ranked.map(async (candidate) => {
        const entry = await scoreCandidate(candidate, timeoutMs);
        return entry
          ? { ...entry, effective: entry.analysis.score + candidatePrior(candidate) }
          : null;
      }),
    )
  ).filter(
    (entry): entry is ScoredCandidate & { effective: number } => entry !== null,
  );
  if (!scored.length) return null;

  scored.sort((a, b) => b.effective - a.effective);
  const best = scored[0];
  const current = scored.find((entry) => entry.candidate.url === options.defaultUrl);
  const minImprovement = options.minImprovement ?? DEFAULT_MIN_IMPROVEMENT;

  const bestIsJunk = isJunkCover(best.analysis);
  const currentIsJunk = Boolean(current && isJunkCover(current.analysis));
  if (best.effective < 55) {
    if (bestIsJunk && (currentIsJunk || best.candidate.url === options.defaultUrl)) {
      return {
        url: '',
        score: best.effective,
        remove: true,
        analysis: best.analysis,
      };
    }
    // A real (if poor) cover still beats a banner/UI image; otherwise keep the
    // current image.
    if (!(currentIsJunk && !bestIsJunk)) return null;
  }
  if (current && best !== current && best.effective < current.effective + minImprovement) {
    return null;
  }

  // Nothing to do when the current image already wins and needs no crop.
  if (best.candidate.url === options.defaultUrl && !best.analysis.crop) return null;

  const cover = await materializeCover(best.file, best.analysis);
  return {
    url: best.candidate.url,
    score: best.effective,
    cover,
    analysis: best.analysis,
  };
}
