export interface LanguageOption {
  code: string;
  label: string;
}

export const LANGUAGES: LanguageOption[] = [
  { code: 'en', label: 'english' },
  { code: 'es', label: 'spanish' },
  { code: 'ca', label: 'catalan' },
  { code: 'gl', label: 'galician' },
  { code: 'eu', label: 'basque' },
  { code: 'fr', label: 'french' },
  { code: 'de', label: 'german' },
  { code: 'it', label: 'italian' },
  { code: 'pt', label: 'portuguese' },
  { code: 'nl', label: 'dutch' },
  { code: 'pl', label: 'polish' },
  { code: 'cs', label: 'czech' },
  { code: 'sk', label: 'slovak' },
  { code: 'hu', label: 'hungarian' },
  { code: 'ro', label: 'romanian' },
  { code: 'ru', label: 'russian' },
  { code: 'uk', label: 'ukrainian' },
  { code: 'sv', label: 'swedish' },
  { code: 'da', label: 'danish' },
  { code: 'no', label: 'norwegian' },
  { code: 'fi', label: 'finnish' },
  { code: 'ja', label: 'japanese' },
  { code: 'ko', label: 'korean' },
  { code: 'zh', label: 'chinese' },
];

/**
 * Accepts an ISO code (en, en-US, es_ES), a known English label (English),
 * or an already-normalized tag. Returns the coherent tag label.
 */
export function languageLabel(input: string | undefined | null): string {
  const value = (input ?? '').trim().toLowerCase();
  if (!value) return '';

  const base = value.split(/[-_]/)[0];
  const match = LANGUAGES.find((language) => language.code === base || language.label === value);
  return match?.label ?? base;
}

export function normalizeTag(tag: string): string {
  return tag
    .toLowerCase()
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const tag of tags) {
    const value = normalizeTag(tag);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    normalized.push(value);
  }

  return normalized;
}

export function splitTags(value: string): string[] {
  return normalizeTags(value.split(','));
}

export function tagsToText(tags: string[]): string {
  return normalizeTags(tags).join(', ');
}

export function replaceLanguageTag(tags: string, language: string): string {
  const next = new Set(splitTags(tags));
  for (const option of LANGUAGES) next.delete(option.label);
  if (language) next.add(languageLabel(language));
  return tagsToText(Array.from(next));
}
