import type { NormalizedBarcode } from '../isbn';
import type { LibibItemType } from '../libib';
import { isPlaceholderCoverUrl } from '../coverFilters';
import { mergeCoverCandidates } from './covers';
import { rpgAdapter } from './rpg';
import { strongTitleMatch } from './titles';
import { tabletopAdapter } from './tabletop';
import type {
  AdapterItem,
  AdapterSettings,
  LookupAdapter,
  LookupOptions,
  LookupOutcome,
} from './types';

export const ADAPTERS: LookupAdapter[] = [rpgAdapter, tabletopAdapter];

export function adapterById(id: string): LookupAdapter | undefined {
  return ADAPTERS.find((adapter) => adapter.id === id);
}

/** Keeps the user's order, drops unknown ids and duplicates. */
export function orderedAdapters(ids: string[]): LookupAdapter[] {
  const seen = new Set<string>();
  const ordered: LookupAdapter[] = [];

  for (const id of ids) {
    if (seen.has(id)) continue;
    const adapter = adapterById(id);
    if (!adapter) continue;
    seen.add(id);
    ordered.push(adapter);
  }

  return ordered;
}

/**
 * Initial adapter for a collection that has never been configured. This is a
 * suggestion only; the user can change it from the collection or scanner.
 */
export function defaultAdapterIds(title: string): string[] {
  if (/\b(board\s*games?|tabletop|boardgame)\b/i.test(title)) return ['tabletop'];
  return ['rpg'];
}

export function adapterSummary(ids: string[]): string {
  const adapters = orderedAdapters(ids);
  return adapters.length ? adapters.map((adapter) => adapter.shortLabel).join(' → ') : 'None';
}

export function itemTypeForBarcode(ids: string[], code: NormalizedBarcode): LibibItemType {
  const adapter = orderedAdapters(ids).find((candidate) => candidate.accepts(code));
  return adapter?.itemType ?? 'book';
}

const SITE_CHROME = /(logo|banner|sprite|icon)/i;

function isBadCover(url?: string): boolean {
  return !url || isPlaceholderCoverUrl(url) || SITE_CHROME.test(url);
}

function qualityDescription(value: string): boolean {
  const text = value.trim();
  if (text.length < 40) return false;
  if (
    /(librer[ií]a|desde 1969|env[ií]o|a[ñn]adir al carrito|buy now|add to cart|portada no disponible|sin stock|in stock|out of stock)/i.test(
      text,
    )
  ) {
    return false;
  }
  return true;
}

/**
 * Anchor precedence wins. Later providers only fill empty fields, except for
 * an obviously bad cover or a missing/generic description, where a better
 * later value is allowed to replace it.
 */
function mergeItems(anchor: AdapterItem, others: AdapterItem[]): AdapterItem {
  const merged = { ...anchor };

  for (const other of others) {
    if (!merged.creators && other.creators) merged.creators = other.creators;
    if (!merged.publisher && other.publisher) merged.publisher = other.publisher;
    if (!merged.publishDate && other.publishDate) merged.publishDate = other.publishDate;
    if (!merged.price && other.price) merged.price = other.price;
    if (!merged.language && other.language) merged.language = other.language;
    if (!merged.players && other.players) merged.players = other.players;
    if (!merged.playTime && other.playTime) merged.playTime = other.playTime;
    if (!merged.ageGroup && other.ageGroup) merged.ageGroup = other.ageGroup;
    if (!merged.isbn13 && other.isbn13) merged.isbn13 = other.isbn13;
    if (!merged.isbn10 && other.isbn10) merged.isbn10 = other.isbn10;
    if (!merged.upc && other.upc) merged.upc = other.upc;
    if (!merged.sourceNote && other.sourceNote) merged.sourceNote = other.sourceNote;

    if (!qualityDescription(merged.description) && qualityDescription(other.description)) {
      merged.description = other.description;
    }

    if (other.coverUrl && isBadCover(merged.coverUrl) && !isBadCover(other.coverUrl)) {
      merged.coverUrl = other.coverUrl;
    }

    // Only compare pictures from another provider when it is describing the
    // same game/book. A provider that found a different title must not be
    // allowed to put its cover into the pool.
    if (other.title && strongTitleMatch(merged.title, other.title)) {
      merged.coverCandidates = mergeCoverCandidates(
        merged.coverCandidates,
        other.coverCandidates,
      );
    }
  }

  return merged;
}

function isCompleteEnough(item: AdapterItem, itemType: LibibItemType): boolean {
  if (!item.title || isBadCover(item.coverUrl)) return false;
  if (!qualityDescription(item.description)) return false;

  if (itemType === 'boardgame') {
    return Boolean(item.players || item.playTime || item.ageGroup);
  }

  return Boolean(item.creators || item.publisher);
}

/**
 * Tries enabled adapters in the user's order, stops as soon as the result is
 * complete enough, and fills gaps from later adapters of the same item type.
 * The highest-precedence adapter with a usable title is the anchor and owns
 * itemType and defaults, so an RPG item never inherits board-game tags (or
 * the other way around).
 */
export async function resolveWithAdapters(
  ids: string[],
  code: NormalizedBarcode,
  settings: AdapterSettings,
  options: LookupOptions = {},
): Promise<LookupOutcome | null> {
  let anchor: { adapter: LookupAdapter; item: AdapterItem } | null = null;
  const others: AdapterItem[] = [];
  const contributors: string[] = [];

  for (const adapter of orderedAdapters(ids)) {
    if (!adapter.accepts(code)) continue;
    if (anchor && adapter.itemType !== anchor.adapter.itemType) continue;

    try {
      const item = await adapter.resolve(code, settings, options);
      if (!item || !item.title) continue;

      if (!anchor) {
        anchor = { adapter, item };
      } else {
        others.push(item);
      }
      if (item.sourceName) contributors.push(item.sourceName);

      const merged = anchor ? mergeItems(anchor.item, others) : null;
      if (anchor && merged && isCompleteEnough(merged, anchor.adapter.itemType)) {
        break;
      }
    } catch (error) {
      console.warn(`[adapter:${adapter.id}]`, error);
    }
  }

  if (!anchor) return null;

  const merged = mergeItems(anchor.item, others);
  const defaults = anchor.adapter.defaults?.(merged) ?? { tags: [] };
  const extraSources = Array.from(
    new Set(contributors.filter((name) => name !== anchor?.item.sourceName)),
  );

  if (extraSources.length > 0) {
    defaults.notes = [defaults.notes, `Also: ${extraSources.join(', ')}`]
      .filter(Boolean)
      .join(' · ');
  }

  return {
    item: merged,
    adapter: anchor.adapter,
    defaults,
    contributors: Array.from(new Set(contributors.filter(Boolean))),
  };
}

export type { AdapterItem, AdapterSettings, LookupAdapter, LookupOutcome } from './types';
