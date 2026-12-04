export type BarcodeKind = 'isbn13' | 'isbn10' | 'upc' | 'ean13' | 'unknown';

export interface NormalizedBarcode {
  raw: string;
  digits: string;
  kind: BarcodeKind;
  isbn13?: string;
  isbn10?: string;
  valid: boolean;
}

export function onlyDigits(value: string): string {
  return value.replace(/\D+/g, '');
}

/** Keeps an ISBN-10 check digit (`X`) while removing separators. */
function cleanIdentifier(value: string): string {
  const compact = value.replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{10,13}$/.test(compact)) return compact;
  if (/^\d{9}X$/.test(compact)) return compact;
  return '';
}

export function isValidISBN13(value: string): boolean {
  const digits = onlyDigits(value);
  if (digits.length !== 13) return false;
  if (!digits.startsWith('978') && !digits.startsWith('979')) return false;

  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(digits[i]) * (i % 2 === 0 ? 1 : 3);
  }
  return (10 - (sum % 10)) % 10 === Number(digits[12]);
}

export function isValidISBN10(value: string): boolean {
  const isbn = value.replace(/[^0-9Xx]/g, '').toUpperCase();
  if (isbn.length !== 10) return false;

  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    sum += Number(isbn[i]) * (10 - i);
  }
  const check = isbn[9] === 'X' ? 10 : Number(isbn[9]);
  return (sum + check) % 11 === 0;
}

export function isbn10To13(value: string): string | undefined {
  const isbn = value.replace(/[^0-9Xx]/g, '').toUpperCase();
  if (isbn.length !== 10) return undefined;

  const core = `978${isbn.slice(0, 9)}`;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(core[i]) * (i % 2 === 0 ? 1 : 3);
  }
  const check = (10 - (sum % 10)) % 10;
  return `${core}${check}`;
}

export function isbn13To10(value: string): string | undefined {
  const digits = onlyDigits(value);
  if (digits.length !== 13 || !digits.startsWith('978')) return undefined;

  const core = digits.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    sum += Number(core[i]) * (10 - i);
  }
  const check = (11 - (sum % 11)) % 11;
  return `${core}${check === 10 ? 'X' : check}`;
}

export function normalizeBarcode(raw: string): NormalizedBarcode {
  // ISBN-10 can end in X, so keep that character for the 10-character shape.
  const compact = raw.replace(/[\s-]/g, '').toUpperCase();
  const isIsbn10Shape = /^\d{9}[\dX]$/.test(compact);
  const digits = isIsbn10Shape ? compact : onlyDigits(raw);
  if (digits.length === 13) {
    if (digits.startsWith('978') || digits.startsWith('979')) {
      return {
        raw,
        digits,
        kind: 'isbn13',
        isbn13: digits,
        isbn10: isbn13To10(digits),
        valid: isValidISBN13(digits),
      };
    }
    return { raw, digits, kind: 'ean13', valid: true };
  }

  if (digits.length === 12) {
    return { raw, digits, kind: 'upc', valid: true };
  }

  if (digits.length === 10) {
    return {
      raw,
      digits,
      kind: 'isbn10',
      isbn13: isbn10To13(digits),
      isbn10: digits.toUpperCase(),
      valid: isValidISBN10(digits),
    };
  }

  return { raw, digits, kind: 'unknown', valid: false };
}

/**
 * Pull an ISBN/UPC out of a QR payload. Accepts plain digits, ISBNs embedded
 * in URLs or text, and our own JSON labels ({"isbn13": "..."}).
 */
export function extractIdentifier(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  if (trimmed.startsWith('{')) {
    try {
      const payload = JSON.parse(trimmed) as Record<string, unknown>;
      for (const key of ['isbn13', 'isbn', 'ean', 'ean13', 'upc', 'barcode', 'identifier']) {
        const value = payload[key];
        if (typeof value === 'string' || typeof value === 'number') {
          const identifier = cleanIdentifier(String(value));
          if (identifier.length >= 10 && identifier.length <= 13) return identifier;
        }
      }
    } catch {
      // Not JSON; fall through to text/URL matching.
    }
  }

  const exact = cleanIdentifier(trimmed);
  if (exact) return exact;

  const match = trimmed.match(/(?:97[89][\s-]?)?(?:\d[\s-]?){9}[\dXx]/);
  if (match) {
    const identifier = cleanIdentifier(match[0]);
    if (identifier.length === 10 || identifier.length === 13) return identifier;
  }

  return '';
}

