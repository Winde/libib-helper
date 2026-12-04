import type { NormalizedBarcode } from '../isbn';
import type { BoxSizeSource } from '../boxSizes';
import type { LibibItemType } from '../libib';

export interface AdapterSettings {
  bggToken?: string;
  gameUpcKey?: string;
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

export interface LookupAdapter {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  itemType: LibibItemType;
  accepts(code: NormalizedBarcode): boolean;
  resolve(code: NormalizedBarcode, settings: AdapterSettings): Promise<AdapterItem | null>;
  defaults?(item: AdapterItem): AdapterDefaults;
}

export interface LookupOutcome {
  item: AdapterItem;
  adapter: LookupAdapter;
  defaults: AdapterDefaults;
  /** Sources that contributed to the merged item, anchor first. */
  contributors?: string[];
}
