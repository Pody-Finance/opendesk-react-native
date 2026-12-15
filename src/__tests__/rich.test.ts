import { describe, expect, it } from 'vitest';
import { extractSources, hostOf, parseHtml, parseMarkdown, textOf, type Block, type Inline } from '../ui/rich';

function links(blocks: Block[]): { href: string; text: string }[] {
  const found: { href: string; text: string }[] = [];
  const walk = (inlines: Inline[]) =>
    inlines.forEach((inline) => {
      if (inline.kind === 'link') {
        found.push({ href: inline.href, text: textOf(inline.children) });
      } else if (inline.kind === 'bold' || inline.kind === 'italic') {
        walk(inline.children);
      }
    });
  blocks.forEach((block) => {
    if (block.kind === 'list') {
      block.items.forEach(walk);
    } else if (block.kind !== 'code') {
      walk(block.inlines);
    }
  });

  return found;
}

describe('parseHtml', () => {
  it('keeps article links from stored HTML', () => {
    const blocks = parseHtml('<p>Read <a href="https://help.example.com/articles/refunds">our refund guide</a> for details.</p>');

    expect(links(blocks)).toEqual([{ href: 'https://help.example.com/articles/refunds', text: 'our refund guide' }]);
    expect(textOf((blocks[0] as { inlines: Inline[] }).inlines)).toBe('Read our refund guide for details.');
  });

  it('turns an AI answer’s trailing link list into sources', () => {
    const html =
      '<p>Refunds take 5–7 days [1].</p><ul><li><a href="https://help.example.com/a/refunds">Refund policy</a></li><li><a href="https://help.example.com/a/cards">Card payments</a></li></ul>';

    const { blocks, sources } = extractSources(parseHtml(html, true));

    expect(sources).toEqual([
      { href: 'https://help.example.com/a/refunds', title: 'Refund policy' },
      { href: 'https://help.example.com/a/cards', title: 'Card payments' },
    ]);
    expect(blocks).toHaveLength(1);
    expect(textOf((blocks[0] as { inlines: Inline[] }).inlines)).toBe('Refunds take 5–7 days.');
  });

  it('leaves a list alone when an item is more than a link', () => {
    const html = '<p>Steps:</p><ul><li>Open <a href="https://example.com/settings">Settings</a></li></ul>';

    const { blocks, sources } = extractSources(parseHtml(html));

    expect(sources).toEqual([]);
    expect(blocks).toHaveLength(2);
  });

  it('never makes unsafe hrefs tappable', () => {
    const blocks = parseHtml('<p><a href="javascript:alert(1)">click</a> and <a href="intent://x">this</a></p>');

    expect(links(blocks)).toEqual([]);
    expect(textOf((blocks[0] as { inlines: Inline[] }).inlines)).toBe('click and this');
  });

  it('decodes entities, honours <br>, drops scripts and styles', () => {
    const blocks = parseHtml('<style>p{}</style><p>Tom &amp; Jerry&#39;s&nbsp;tips<br>Line two</p><script>alert(1)</script>');

    expect(blocks).toHaveLength(1);
    expect(textOf((blocks[0] as { inlines: Inline[] }).inlines)).toBe("Tom & Jerry's tips\nLine two");
  });

  it('keeps bold, lists, quotes and code', () => {
    const blocks = parseHtml(
      '<div><p>Hi <strong>Jamie</strong>,</p><ol><li>First</li><li>Second</li></ol><blockquote>Quoted</blockquote><pre><code>npm i</code></pre></div>',
    );

    expect(blocks.map((block) => block.kind)).toEqual(['paragraph', 'list', 'quote', 'code']);
    expect(blocks[1]).toMatchObject({ kind: 'list', ordered: true });
    expect(blocks[3]).toEqual({ kind: 'code', text: 'npm i' });
  });

  it('survives unclosed and stray tags', () => {
    const blocks = parseHtml('<p>Open <b>bold <i>both</p></b> tail</i> < 5');

    expect(textOf(blocks.flatMap((block) => (block.kind === 'paragraph' ? block.inlines : [])))).toContain('Open bold both');
  });
});

describe('parseMarkdown', () => {
  it('links markdown links and bare URLs', () => {
    const blocks = parseMarkdown('See [the guide](https://help.example.com/g) or https://example.com/faq.');

    expect(links(blocks)).toEqual([
      { href: 'https://help.example.com/g', text: 'the guide' },
      { href: 'https://example.com/faq', text: 'https://example.com/faq' },
    ]);
  });

  it('turns a trailing markdown link list into sources', () => {
    const { sources } = extractSources(parseMarkdown('Here you go.\n\n- [Refunds](https://help.example.com/r)\n- [Cards](https://help.example.com/c)'));

    expect(sources.map((source) => source.title)).toEqual(['Refunds', 'Cards']);
  });

  it('strips citation markers and hides half-typed markup while streaming', () => {
    const blocks = parseMarkdown('It is **free** [1] and [see **more', true);

    expect(textOf((blocks[0] as { inlines: Inline[] }).inlines)).toBe('It is free and see more');
  });

  it('keeps unsafe markdown links as plain text', () => {
    expect(links(parseMarkdown('[x](javascript:alert(1))'))).toEqual([]);
  });
});

describe('hostOf', () => {
  it('shows the bare domain', () => {
    expect(hostOf('https://www.help.example.com/a?b=1')).toBe('help.example.com');
    expect(hostOf('mailto:a@b.c')).toBe('');
  });
});
