import {
  extractIdentifier,
  isbn10To13,
  isbn13To10,
  isValidISBN10,
  isValidISBN13,
  normalizeBarcode,
  onlyDigits,
} from '../src/isbn';

describe('onlyDigits', () => {
  it('removes every non-digit character', () => {
    expect(onlyDigits('978-0-306-40615-7')).toBe('9780306406157');
    expect(onlyDigits('ISBN 0306406152')).toBe('0306406152');
    expect(onlyDigits('')).toBe('');
  });
});

describe('isValidISBN13', () => {
  it('accepts a valid 978 ISBN', () => {
    expect(isValidISBN13('9780306406157')).toBe(true);
    expect(isValidISBN13('978-0-306-40615-7')).toBe(true);
  });

  it('accepts a valid 979 ISBN', () => {
    expect(isValidISBN13('9791090636071')).toBe(true);
  });

  it('rejects a bad check digit', () => {
    expect(isValidISBN13('9780306406150')).toBe(false);
  });

  it('rejects non-book EAN-13 values', () => {
    expect(isValidISBN13('4006381333931')).toBe(false);
  });

  it('rejects the wrong length', () => {
    expect(isValidISBN13('978030640615')).toBe(false);
    expect(isValidISBN13('')).toBe(false);
  });
});

describe('isValidISBN10', () => {
  it('accepts a numeric check digit', () => {
    expect(isValidISBN10('0306406152')).toBe(true);
    expect(isValidISBN10('0-306-40615-2')).toBe(true);
  });

  it('accepts an X check digit in either case', () => {
    expect(isValidISBN10('080442957X')).toBe(true);
    expect(isValidISBN10('080442957x')).toBe(true);
  });

  it('rejects a bad check digit', () => {
    expect(isValidISBN10('0306406153')).toBe(false);
    expect(isValidISBN10('0804429571')).toBe(false);
  });

  it('rejects the wrong length', () => {
    expect(isValidISBN10('030640615')).toBe(false);
  });
});

describe('ISBN-10 / ISBN-13 conversion', () => {
  it('converts ISBN-10 to ISBN-13', () => {
    expect(isbn10To13('0306406152')).toBe('9780306406157');
    expect(isbn10To13('0-8044-2957-X')).toBe('9780804429573');
  });

  it('converts ISBN-13 back to ISBN-10 when the prefix allows it', () => {
    expect(isbn13To10('9780306406157')).toBe('0306406152');
    expect(isbn13To10('9780804429573')).toBe('080442957X');
  });

  it('does not convert 979 ISBNs to ISBN-10', () => {
    expect(isbn13To10('9791090636071')).toBeUndefined();
  });

  it('returns undefined for malformed input', () => {
    expect(isbn10To13('123')).toBeUndefined();
    expect(isbn13To10('4006381333931')).toBeUndefined();
    expect(isbn13To10('978030640615')).toBeUndefined();
  });

  it('round-trips valid ISBN values', () => {
    for (const isbn13 of ['9780306406157', '9780804429573', '9780786970100']) {
      const isbn10 = isbn13To10(isbn13);
      expect(isbn10).toBeDefined();
      expect(isbn10To13(isbn10 as string)).toBe(isbn13);
    }
  });
});

describe('normalizeBarcode', () => {
  it('recognizes an ISBN-13 and derives the ISBN-10', () => {
    expect(normalizeBarcode('978-0-306-40615-7')).toEqual({
      raw: '978-0-306-40615-7',
      digits: '9780306406157',
      kind: 'isbn13',
      isbn13: '9780306406157',
      isbn10: '0306406152',
      valid: true,
    });
  });

  it('flags an ISBN-13 with a bad checksum as invalid', () => {
    const normalized = normalizeBarcode('9780306406150');
    expect(normalized.kind).toBe('isbn13');
    expect(normalized.valid).toBe(false);
  });

  it('recognizes a 979 ISBN-13 without an ISBN-10 counterpart', () => {
    const normalized = normalizeBarcode('9791090636071');
    expect(normalized.kind).toBe('isbn13');
    expect(normalized.isbn10).toBeUndefined();
    expect(normalized.valid).toBe(true);
  });

  it('recognizes a UPC-A', () => {
    expect(normalizeBarcode('012345678905')).toMatchObject({
      digits: '012345678905',
      kind: 'upc',
      valid: true,
    });
  });

  it('recognizes a non-ISBN EAN-13', () => {
    expect(normalizeBarcode('4006381333931')).toMatchObject({
      digits: '4006381333931',
      kind: 'ean13',
      valid: true,
    });
  });

  it('recognizes a legacy ISBN-10 with an X check digit', () => {
    const normalized = normalizeBarcode('0-8044-2957-X');
    expect(normalized).toMatchObject({
      digits: '080442957X',
      kind: 'isbn10',
      isbn10: '080442957X',
      isbn13: '9780804429573',
      valid: true,
    });
  });

  it('recognizes a numeric ISBN-10', () => {
    expect(normalizeBarcode('0306406152')).toMatchObject({
      kind: 'isbn10',
      isbn10: '0306406152',
      isbn13: '9780306406157',
      valid: true,
    });
  });

  it('marks an unrecognized length as unknown', () => {
    expect(normalizeBarcode('12345')).toMatchObject({
      digits: '12345',
      kind: 'unknown',
      valid: false,
    });
  });
});

describe('extractIdentifier', () => {
  it('accepts plain 10 to 13 digit codes', () => {
    expect(extractIdentifier('9780306406157')).toBe('9780306406157');
    expect(extractIdentifier('0306406152')).toBe('0306406152');
    expect(extractIdentifier('012345678905')).toBe('012345678905');
  });

  it('accepts a legacy ISBN-10 with an X check digit', () => {
    expect(extractIdentifier('080442957X')).toBe('080442957X');
    expect(extractIdentifier('0-8044-2957-X')).toBe('080442957X');
  });

  it('strips separators from an ISBN-13', () => {
    expect(extractIdentifier('978-0-306-40615-7')).toBe('9780306406157');
    expect(extractIdentifier('978 0 306 40615 7')).toBe('9780306406157');
  });

  it('pulls an ISBN out of a URL or surrounding text', () => {
    expect(extractIdentifier('https://example.com/books/9780306406157')).toBe(
      '9780306406157',
    );
    expect(extractIdentifier('ISBN: 978-0-306-40615-7 (hardcover)')).toBe('9780306406157');
  });

  it('reads known keys from our JSON labels', () => {
    expect(extractIdentifier('{"isbn13":"978-0-306-40615-7"}')).toBe('9780306406157');
    expect(extractIdentifier('{"isbn":"0306406152"}')).toBe('0306406152');
    expect(extractIdentifier('{"upc":12345678905}')).toBe('12345678905');
    expect(extractIdentifier('{"identifier":"080442957X"}')).toBe('080442957X');
  });

  it('ignores JSON without a usable identifier', () => {
    expect(extractIdentifier('{"isbn13":"123"}')).toBe('');
    expect(extractIdentifier('{"title":"No barcode here"}')).toBe('');
  });

  it('ignores unparseable JSON and unfindable codes', () => {
    expect(extractIdentifier('{"isbn13":9780306406157')).toBe('9780306406157');
    expect(extractIdentifier('not a barcode')).toBe('');
    expect(extractIdentifier('')).toBe('');
  });
});
