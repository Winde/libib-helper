import { Platform } from 'react-native';
import type { CollectionItem } from '../collection';

export const PAGE_PADDING = 20;
export const SHELF_GAP = 10;

export const serif = Platform.select({ ios: 'Georgia', android: 'serif', default: 'serif' });

export const room = {
  top: '#2A1B12',
  middle: '#150E09',
  bottom: '#060403',
  woodDark: '#24140C',
  wood: '#5B3A24',
  woodLight: '#9B6A45',
  woodEdge: '#C18A5C',
  brass: '#C9A24A',
  brassSoft: '#EAD09A',
  brassInk: '#25190A',
  paper: '#F2E5CE',
  paperMuted: '#C8B395',
  paperInk: '#2B1B10',
  page: '#E9DDC4',
  shadow: '#000000',
};

/** The games room swaps the library wallpaper for green baize and brass. */
export const gameRoom = {
  top: '#182A20',
  middle: '#0A140F',
  bottom: '#030705',
  felt: '#1E3A2A',
  feltLight: '#2B4B37',
  feltDark: '#10241A',
};

export const COVER_COLORS = [
  { top: '#7B3A33', bottom: '#421C19', ink: '#F7E9D0', accent: '#D7B36A' },
  { top: '#37576A', bottom: '#1B2F3B', ink: '#EDE7D6', accent: '#D7B36A' },
  { top: '#5A4570', bottom: '#2E2340', ink: '#F2E8D6', accent: '#D7B36A' },
  { top: '#46634A', bottom: '#223622', ink: '#EEE7D2', accent: '#D7B36A' },
  { top: '#7A5B30', bottom: '#3F2C14', ink: '#F6E9CF', accent: '#E8C97F' },
  { top: '#65384A', bottom: '#351A25', ink: '#F1E3D2', accent: '#D7B36A' },
  { top: '#315D58', bottom: '#17312E', ink: '#EAE9D6', accent: '#D7B36A' },
  { top: '#584836', bottom: '#2B2219', ink: '#F2E8D5', accent: '#D7B36A' },
];

export type ViewMode = 'shelves' | 'index';
export type ShelfKind = 'books' | 'games';

export function shelfKindForTitle(title: string): ShelfKind {
  return /(?:board\s*games?|boardgames?|tabletop|games?|juegos?|ludoteca|jdr)/i.test(title)
    ? 'games'
    : 'books';
}

export function shelfKindForItems(items: CollectionItem[], fallback: ShelfKind): ShelfKind {
  if (!items.length) return fallback;
  let games = 0;
  let books = 0;
  for (const item of items) {
    if (item.itemType === 'boardgame') games += 1;
    else if (item.itemType === 'book') books += 1;
  }
  if (games > books) return 'games';
  if (books > games) return 'books';
  return fallback;
}

export function hash(text: string): number {
  let value = 0;
  for (let index = 0; index < text.length; index += 1) {
    value = (value * 31 + text.charCodeAt(index)) >>> 0;
  }
  return value;
}

export function coverPalette(title: string) {
  return COVER_COLORS[hash(title) % COVER_COLORS.length];
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}