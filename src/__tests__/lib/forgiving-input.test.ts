import { describe, expect, it } from 'vitest';
import { formatMoneyInput, normalizeProductUrl, parseMoney } from '@/lib/input/forgiving';

describe('normalizeProductUrl', () => {
  it.each([
    ['https://a.aliexpress.com/_mKeMeJp', 'https://a.aliexpress.com/_mKeMeJp'],
    ['  https://a.aliexpress.com/_mKeMeJp  ', 'https://a.aliexpress.com/_mKeMeJp'],
    ['a.aliexpress.com/_mKeMeJp', 'https://a.aliexpress.com/_mKeMeJp'],
    ['www.aliexpress.com/item/1005006.html', 'https://www.aliexpress.com/item/1005006.html'],
    ['http://example.com/p/1', 'http://example.com/p/1'],
    ['example.com/catalog.csv', 'https://example.com/catalog.csv'],
    // Share text from the AliExpress app.
    [
      'Check out this product on AliExpress! US $12.40 | Wireless earbuds https://a.aliexpress.com/_mKeMeJp',
      'https://a.aliexpress.com/_mKeMeJp',
    ],
    ['Look: a.aliexpress.com/_mKeMeJp — nice', 'https://a.aliexpress.com/_mKeMeJp'],
    // Sentence punctuation and brackets stuck to the end.
    ['https://example.com/item/1.html.', 'https://example.com/item/1.html'],
    ['(https://example.com/item/1.html)', 'https://example.com/item/1.html'],
    ['https://example.com/a?b=1&c=2!', 'https://example.com/a?b=1&c=2'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeProductUrl(input)).toBe(expected);
  });

  it.each([
    [''],
    ['   '],
    ['not a link'],
    ['javascript:alert(1)'],
    ['ftp://example.com/file.csv'],
    ['localhost/products'],
    ['12.40'],
  ])('rejects %j', (input) => {
    expect(normalizeProductUrl(input)).toBeNull();
  });
});

describe('parseMoney', () => {
  it.each([
    ['12.40', 1240],
    ['12.4', 1240],
    ['12', 1200],
    ['0', 0],
    ['$12.40', 1240],
    ['US $12.40', 1240],
    ['12.40 USD', 1240],
    ['€12,40', 1240],
    ['12,40 €', 1240],
    ['12,4', 1240],
    ['1,234', 123400],
    ['1,234.50', 123450],
    ['1.234,50', 123450],
    ['1 234,50', 123450],
    ['1.234.567', 123456700],
    ['.99', 99],
    [' 12.405 ', 1241],
  ])('%j → %d cents', (input, cents) => {
    expect(parseMoney(input)).toBe(cents);
  });

  it.each([[''], ['  '], ['abc'], ['-5'], ['−5'], ['10-15'], ['12 15'], ['$12.40 / $15'], ['.'], ['1.2.3,4,5']])(
    'rejects %j',
    (input) => {
      expect(parseMoney(input)).toBeNull();
    },
  );
});

describe('formatMoneyInput', () => {
  it('formats cents as a plain two-decimal amount', () => {
    expect(formatMoneyInput(1240)).toBe('12.40');
    expect(formatMoneyInput(0)).toBe('0.00');
    expect(formatMoneyInput(null)).toBe('');
  });
});
