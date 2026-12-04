import {
  LANGUAGES,
  languageLabel,
  normalizeTag,
  normalizeTags,
  replaceLanguageTag,
  splitTags,
  tagsToText,
} from '../src/tags';

describe('languageLabel', () => {
  it('maps ISO 639-1 codes to labels', () => {
    expect(languageLabel('en')).toBe('english');
    expect(languageLabel('es')).toBe('spanish');
    expect(languageLabel('ca')).toBe('catalan');
  });

  it('accepts region and underscore variants', () => {
    expect(languageLabel('en-US')).toBe('english');
    expect(languageLabel('es_ES')).toBe('spanish');
    expect(languageLabel('ca-ES-valencia')).toBe('catalan');
  });

  it('maps ISO 639-2 aliases', () => {
    expect(languageLabel('eng')).toBe('english');
    expect(languageLabel('spa')).toBe('spanish');
    expect(languageLabel('fre')).toBe('french');
    expect(languageLabel('ger')).toBe('german');
    expect(languageLabel('dut')).toBe('dutch');
    expect(languageLabel('chi')).toBe('chinese');
  });

  it('accepts an already-normalized English label', () => {
    expect(languageLabel('Spanish')).toBe('spanish');
    expect(languageLabel('  CATALAN ')).toBe('catalan');
  });

  it('passes through an unknown code in lowercase', () => {
    expect(languageLabel('xx')).toBe('xx');
    expect(languageLabel('Klingon')).toBe('klingon');
  });

  it('returns an empty string for missing input', () => {
    expect(languageLabel(undefined)).toBe('');
    expect(languageLabel(null)).toBe('');
    expect(languageLabel('   ')).toBe('');
  });

  it('keeps the language list keyed by unique codes', () => {
    expect(new Set(LANGUAGES.map((language) => language.code)).size).toBe(
      LANGUAGES.length,
    );
    for (const language of LANGUAGES) {
      expect(languageLabel(language.code)).toBe(language.label);
    }
  });
});

describe('normalizeTag', () => {
  it('lowercases, trims and collapses whitespace', () => {
    expect(normalizeTag('  Dungeons   & Dragons  ')).toBe('dungeons & dragons');
  });

  it('turns commas into spaces so tags cannot split', () => {
    expect(normalizeTag('fantasy, horror')).toBe('fantasy horror');
  });

  it('handles an empty tag', () => {
    expect(normalizeTag('   ')).toBe('');
  });
});

describe('normalizeTags', () => {
  it('normalizes, drops empties and deduplicates in order', () => {
    expect(
      normalizeTags([' RPG ', 'rpg', 'Dungeons  & Dragons', '', '  ', 'Fantasy, Horror']),
    ).toEqual(['rpg', 'dungeons & dragons', 'fantasy horror']);
  });

  it('handles an empty list', () => {
    expect(normalizeTags([])).toEqual([]);
  });
});

describe('splitTags / tagsToText', () => {
  it('splits a comma-separated string', () => {
    expect(splitTags('RPG, OSR , rpg, ')).toEqual(['rpg', 'osr']);
  });

  it('joins normalized tags', () => {
    expect(tagsToText([' RPG ', 'RPG', 'OSR'])).toBe('rpg, osr');
    expect(tagsToText([])).toBe('');
  });
});

describe('replaceLanguageTag', () => {
  it('adds the language label when missing', () => {
    expect(replaceLanguageTag('rpg, osr', 'Spanish')).toBe('rpg, osr, spanish');
  });

  it('replaces an existing language tag', () => {
    expect(replaceLanguageTag('rpg, english, osr', 'es')).toBe('rpg, osr, spanish');
  });

  it('removes the language tag when cleared', () => {
    expect(replaceLanguageTag('rpg, french, osr', '')).toBe('rpg, osr');
  });

  it('keeps tags that merely contain a language name', () => {
    expect(replaceLanguageTag('english literature, rpg', 'french')).toBe(
      'english literature, rpg, french',
    );
  });
});
