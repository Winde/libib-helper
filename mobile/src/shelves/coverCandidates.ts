import { defaultAdapterIds, resolveWithAdapters } from '../adapters';
import { rankCoverCandidates } from '../adapters/covers';
import type { AdapterSettings, CoverCandidate } from '../adapters/types';
import type { CollectionItem } from '../collection';
import {
  clearEnrichmentCache,
  resolveShopCoverCandidates,
} from '../enrichment';
import { normalizeBarcode, type NormalizedBarcode } from '../isbn';

/**
 * The identifier a collection item was catalogued with. Libib stores ISBN-13s
 * in `ean_isbn13` and game UPCs / ISBN-10s in `upc_isbn10`; either can be the
 * one the lookup adapters understand.
 */
export function itemBarcode(item: CollectionItem): NormalizedBarcode | null {
  for (const raw of [item.isbn13, item.upc]) {
    const value = raw?.trim();
    if (!value) continue;
    const normalized = normalizeBarcode(value);
    if (normalized.kind !== 'unknown' && normalized.digits.length >= 10) return normalized;
  }
  return null;
}

/**
 * Asks the collection's lookup adapters for every cover they can find for an
 * existing item. The item's current cover is always kept in the list so the
 * picker can compare it with the alternatives.
 */
export async function itemCoverCandidates(
  item: CollectionItem,
  options: {
    adapterIds?: string[];
    settings?: AdapterSettings;
    libraryTitle?: string;
    limit?: number;
  } = {},
): Promise<CoverCandidate[]> {
  const limit = options.limit ?? 8;
  const code = itemBarcode(item);
  if (!code) return rankCoverCandidates([], item.coverUrl, limit);

  const ids = options.adapterIds?.length
    ? options.adapterIds
    : defaultAdapterIds(options.libraryTitle ?? item.title);

  try {
    // "Find covers" is an explicit request for a fresh answer. Without this,
    // an incomplete 24-hour cache entry would keep hiding newly available
    // covers for the whole session.
    if (code.isbn13) await clearEnrichmentCache(code.isbn13);
    const outcome = await resolveWithAdapters(ids, code, options.settings ?? {}, {
      title: item.title,
    });
    let candidates = outcome?.item.coverCandidates;
    // A publisher EAN is not an ISBN, so the RPG adapter rejects it. The
    // books it labels can still be found on the RPG shops by that code or by
    // the known shelf title; only the cover is used.
    if (!candidates?.length && code.kind === 'ean13' && ids.includes('rpg')) {
      candidates = await resolveShopCoverCandidates(code.digits, item.title);
    }
    return rankCoverCandidates(candidates, item.coverUrl, limit);
  } catch {
    // A cover picker must still open when a provider is offline; the current
    // image and the device upload options remain available.
    return rankCoverCandidates([], item.coverUrl, limit);
  }
}
