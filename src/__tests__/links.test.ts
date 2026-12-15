import { describe, expect, it } from 'vitest';
import { linkParts, shortLabel, trimUrl } from '../ui/links';

describe('shortLabel', () => {
  it('keeps a short address whole, without the scheme or www', () => {
    expect(shortLabel('https://www.example.com/help/shipping')).toBe('example.com/help/shipping');
    expect(shortLabel('https://example.com/')).toBe('example.com');
  });

  it('cuts a long path at a segment, and drops the query', () => {
    expect(shortLabel('https://example.com/help/returns/start-a-return-for-your-order?order=1042&lang=en')).toBe(
      'example.com/help/returns/…',
    );
  });

  it('shortens what it cannot parse', () => {
    expect(shortLabel('not a url at all, but a very long string of words')).toBe('not a url at all, but a very long stri…');
  });
});

describe('trimUrl', () => {
  it("drops the sentence's punctuation but keeps a parenthesis the address opened", () => {
    expect(trimUrl('https://example.com/help.')).toBe('https://example.com/help');
    expect(trimUrl('https://en.wikipedia.org/wiki/Lamp_(design)')).toBe('https://en.wikipedia.org/wiki/Lamp_(design)');
    expect(trimUrl('https://example.com/a),')).toBe('https://example.com/a');
  });
});

describe('linkParts', () => {
  it('turns addresses and emails into short links and leaves the rest as text', () => {
    expect(linkParts('Start at https://example.com/help/returns/start?order=1042, or write to help@example.com.')).toEqual([
      { text: 'Start at ' },
      { text: 'example.com/help/returns/start', href: 'https://example.com/help/returns/start?order=1042' },
      { text: ', or write to ' },
      { text: 'help@example.com', href: 'mailto:help@example.com' },
      { text: '.' },
    ]);
  });

  it('links a bare www address over https', () => {
    expect(linkParts('See www.example.com')).toEqual([{ text: 'See ' }, { text: 'example.com', href: 'https://www.example.com' }]);
  });

  it('leaves hosts without a dot and plain text alone', () => {
    expect(linkParts('Try https://localhost or www.')).toEqual([{ text: 'Try https://localhost or www.' }]);
    expect(linkParts('No links here')).toEqual([{ text: 'No links here' }]);
    expect(linkParts('')).toEqual([]);
  });
});
