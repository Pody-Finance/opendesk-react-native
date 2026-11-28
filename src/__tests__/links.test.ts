import { describe, expect, it } from 'vitest';
import { homeConversations, sortConversations } from '../conversations';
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

describe('home conversations', () => {
  const at = (days: number) => new Date(Date.parse('2026-11-28T12:00:00Z') - days * 86400000).toISOString();
  const now = Date.parse('2026-11-28T12:00:00Z');

  it('lists open conversations first, then finished ones, each newest first', () => {
    const list = [
      { id: 'a', status: 'solved' as const, last_message_at: at(1) },
      { id: 'b', status: 'open' as const, last_message_at: at(5) },
      { id: 'c', status: 'pending' as const, last_message_at: at(2) },
    ];
    expect(sortConversations(list).map((c) => c.id)).toEqual(['c', 'b', 'a']);
  });

  it('keeps finished ones over 30 days old off the home screen, and shows six at most', () => {
    const list = [
      { id: 'old', status: 'closed' as const, last_message_at: at(31) },
      ...Array.from({ length: 7 }, (_, i) => ({ id: `o${i}`, status: 'open' as const, last_message_at: at(i) })),
    ];
    const home = homeConversations(list, now);
    expect(home.shown.map((c) => c.id)).toEqual(['o0', 'o1', 'o2', 'o3', 'o4', 'o5']);
    expect(home.hidden).toBe(2);
  });
});
