import { describe, it, expect } from 'vitest';
import { child, childrenOf, parseXml, textOf } from '@/lib/adapters/ebay/xml';

describe('parseXml', () => {
  it('reads nested elements, attributes and text', () => {
    const root = parseXml('<?xml version="1.0"?><A xmlns="urn:x"><B id="1"><C currencyID="USD">24.99</C></B><B id="2"/></A>');
    expect(root.name).toBe('A');
    expect(childrenOf(root, 'B')).toHaveLength(2);
    expect(child(root, 'B', 'C')?.attrs.currencyID).toBe('USD');
    expect(textOf(root, 'B', 'C')).toBe('24.99');
    expect(root.attrs).toEqual({}); // xmlns is not an attribute we expose
  });

  it('decodes entities and CDATA, and keeps text around comments', () => {
    const root = parseXml('<A><T>Tom &amp; Jerry&apos;s &lt;best&gt; &#65;&#x42;</T><U><![CDATA[a < b & c]]></U><V>x<!-- c -->y</V></A>');
    expect(textOf(root, 'T')).toBe("Tom & Jerry's <best> AB");
    expect(textOf(root, 'U')).toBe('a < b & c');
    expect(textOf(root, 'V')).toBe('xy');
  });

  it('strips namespace prefixes from names', () => {
    const root = parseXml('<soap:Envelope xmlns:soap="x"><soap:Body><Ack>Success</Ack></soap:Body></soap:Envelope>');
    expect(root.name).toBe('Envelope');
    expect(textOf(root, 'Body', 'Ack')).toBe('Success');
  });

  it('does not expand entities declared in a DOCTYPE', () => {
    const root = parseXml('<!DOCTYPE a [<!ENTITY boom "BOOM">]><a>&boom;</a>');
    expect(root.text).toBe('&boom;');
  });

  it('leaves unknown or out-of-range numeric entities alone', () => {
    expect(parseXml('<a>&#99999999;&nope;</a>').text).toBe('&#99999999;&nope;');
  });

  it('rejects malformed documents', () => {
    expect(() => parseXml('<a><b></a>')).toThrow(/Malformed/);
    expect(() => parseXml('<a>')).toThrow(/never closed/);
    expect(() => parseXml('</a>')).toThrow(/Malformed/);
    expect(() => parseXml('just text')).toThrow(/no root/);
    expect(() => parseXml('')).toThrow(/no root/);
  });

  it('refuses absurd nesting instead of overflowing the stack', () => {
    const deep = '<a>'.repeat(5000) + '</a>'.repeat(5000);
    expect(() => parseXml(deep)).toThrow(/too deeply/);
  });

  it('returns undefined for missing paths and empty text', () => {
    const root = parseXml('<a><b></b></a>');
    expect(textOf(root, 'b')).toBeUndefined();
    expect(textOf(root, 'x', 'y')).toBeUndefined();
    expect(childrenOf(root, 'x', 'y')).toEqual([]);
  });
});
