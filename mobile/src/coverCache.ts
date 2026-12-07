import type { CacheHandle } from './cache';
import type { CollectionItem } from './collection';
import { isPlaceholderCoverUrl } from './coverFilters';

/** Stable, filesystem-safe name for a cover URL. */
export function coverFileName(url: string): string {
  let hash = 2166136261;
  for (let index = 0; index < url.length; index += 1) {
    hash ^= url.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const extension = url.match(/\.(jpe?g|png|webp|gif|avif)(?:\?|$)/i)?.[1] ?? 'jpg';
  return `${(hash >>> 0).toString(16)}.${extension.toLowerCase().replace('jpeg', 'jpg')}`;
}

/**
 * Saves the covers of the page the user is looking at. Runs after the page is
 * already on screen, is best-effort, and skips anything already stored. A later
 * backup then finds those covers already local and asks Libib for nothing.
 */
export async function cacheCovers(
  cache: CacheHandle,
  libraryId: number,
  items: readonly CollectionItem[],
): Promise<void> {
  const targets = items.filter(
    (item) =>
      item.coverUrl &&
      !item.coverUrl.startsWith('data:') &&
      !isPlaceholderCoverUrl(item.coverUrl),
  );
  if (!targets.length) return;

  const cached = cache.items(libraryId);
  const known = new Set(cached.map((item) => item.id));
  const stored = new Set(
    cached.filter((item) => item.coverPath).map((item) => item.id),
  );
  const pending = targets.filter(
    (item) => known.has(item.id) && !stored.has(item.id),
  );
  if (!pending.length) return;

  let Directory: typeof import('expo-file-system').Directory;
  let File: typeof import('expo-file-system').File;
  let Paths: typeof import('expo-file-system').Paths;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fileSystem = require('expo-file-system') as typeof import('expo-file-system');
    Directory = fileSystem.Directory;
    File = fileSystem.File;
    Paths = fileSystem.Paths;
  } catch {
    return;
  }
  if (!Directory || !File || !Paths?.document) return;

  try {
    const directory = new Directory(Paths.document, 'covers');
    if (!directory.exists) directory.create();
    if (typeof File.downloadFileAsync !== 'function') return;

    const updates = new Map<string, string>();
    for (const item of pending) {
      const url = item.coverUrl as string;
      try {
        const destination = new File(directory, coverFileName(url));
        if (!destination.exists) {
          await File.downloadFileAsync(url, destination);
        }
        updates.set(item.id, destination.uri);
      } catch {
        // A missing cover is not worth failing the shelf for.
      }
    }

    if (updates.size) await cache.setCoverPaths(libraryId, updates);
  } catch {
    // Best-effort cache; the remote cover still renders.
  }
}
