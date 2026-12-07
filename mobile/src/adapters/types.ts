import type { NormalizedBarcode } from '../isbn';
import type { BoxSizeSource } from '../boxSizes';
import type { LibibItemType } from '../libib';

export interface AdapterSettings {
  bggToken?: string;
  gameUpcKey?: string;
}

/**
 * One image URL a provider offered for the same item. Providers often expose
 * several sizes or gallery shots; the adapter keeps them so a later cover
 * scorer can compare them instead of accepting the first one.
 */
export interface CoverCandidate {
  url: string;
  /** The provider or page host the image came from. */
  source: string;
  /** Position in the provider's gallery, primary first. */
  position?: number;
  /**
   * A source-specific hint, set by the adapter that understands that source.
   * The generic scorer does not inspect provider URL conventions.
   */
  prior?: number;
}

export interface AdapterItem {
  /** The barcode exactly as it was scanned (ISBN-13, EAN-13 or UPC-A digits). */
  barcode: string;
  isbn13?: string;
  isbn10?: string;
  upc?: string;
  title: string;
  creators: string;
  publisher: string;
  publishDate: string;
  description: string;
  price: string;
  coverUrl?: string;
  coverCandidates?: CoverCandidate[];
  sourceUrl: string;
  sourceName: string;
  /** A caveat from the source, shown in the review form notes. */
  sourceNote?: string;
  language?: string;
  players?: string;
  playTime?: string;
  ageGroup?: string;
  /** Physical box size in millimeters, when a source provides an edition. */
  boxLengthMm?: number;
  boxWidthMm?: number;
  boxDepthMm?: number;
  boxWeightG?: number;
  boxVersionId?: number;
  boxSizeSource?: BoxSizeSource;
}

export interface AdapterDefaults {
  tags: string[];
  group?: string;
  notes?: string;
}

export interface LookupOptions {
  /** Known title, available when re-looking-up an item already on a shelf. */
  title?: string;
}

export interface LookupAdapter {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  itemType: LibibItemType;
  accepts(code: NormalizedBarcode): boolean;
  resolve(
    code: NormalizedBarcode,
    settings: AdapterSettings,
    options?: LookupOptions,
  ): Promise<AdapterItem | null>;
  defaults?(item: AdapterItem): AdapterDefaults;
}

export interface LookupOutcome {
  item: AdapterItem;
  adapter: LookupAdapter;
  defaults: AdapterDefaults;
  /** Sources that contributed to the merged item, anchor first. */
  contributors?: string[];
}
