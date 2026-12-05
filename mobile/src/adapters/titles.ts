const TITLE_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'this',
  'that',
  'new',
  'edition',
  'version',
  'board',
  'game',
  'games',
  'card',
  'cards',
  'juego',
  'juegos',
  'mesa',
  'cartas',
  'de',
  'del',
  'la',
  'el',
  'los',
  'las',
  'y',
]);

export function normalizeTitle(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function titleWords(value: string): string[] {
  return normalizeTitle(value)
    .split(' ')
    .filter((word) => word.length > 2 && !TITLE_STOP_WORDS.has(word));
}

/** True when two titles share a meaningful word, e.g. Gloomhaven. */
export function titlesOverlap(a: string, b: string): boolean {
  const words = new Set(titleWords(a));
  return titleWords(b).some((word) => words.has(word));
}

/**
 * A stricter match for deciding whether a provider is describing the same
 * game. One shared word is not enough: "Quest" must not match "Warhammer
 * Quest: The Adventure Card Game". Extra tokens are tolerated when they are
 * just a shop, language or edition suffix.
 */
export function strongTitleMatch(a: string, b: string): boolean {
  if (normalizeTitle(a) === normalizeTitle(b)) return true;

  const left = new Set(titleWords(a));
  const right = new Set(titleWords(b));
  if (!left.size || !right.size) return false;

  let shared = 0;
  for (const word of left) {
    if (right.has(word)) shared += 1;
  }
  if (!shared) return false;

  const union = left.size + right.size - shared;
  const jaccard = shared / union;
  const minSize = Math.min(left.size, right.size);
  return jaccard >= 0.6 || (shared === minSize && minSize >= 2);
}
