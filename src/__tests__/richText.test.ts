import { describe, expect, it } from 'vitest';
import { linkParts } from '../ui/links';
import { decodeEntities, htmlBlocks, markdownBlocks, textBlocks } from '../ui/richText';

describe('htmlBlocks', () => {
  it('keeps the address of a link written with words, which body_text loses', () => {
    expect(htmlBlocks('<p>See <a href="https://example.com/returns">our returns policy</a> for details.</p>')).toEqual([
      {
        type: 'text',
        runs: [{ text: 'See ' }, { text: 'our returns policy', href: 'https://example.com/returns' }, { text: ' for details.' }],
      },
    ]);
  });

  it('links mailto, and leaves unsafe or missing hrefs as text', () => {
    const [block] = htmlBlocks(
      `<p><a href='mailto:help@example.com'>Email us</a>, <a href="javascript:alert(1)">this</a> or <a>that</a></p>`,
    );
    expect(block).toEqual({
      type: 'text',
      runs: [{ text: 'Email us', href: 'mailto:help@example.com' }, { text: ', this or that' }],
    });
  });

  it('gives a link that shows its own address a short label, and links addresses written as text', () => {
    const [block] = htmlBlocks(
      '<p><a href="https://example.com/help/returns/start-a-return?order=1042">https://example.com/help/returns/start-a-return?order=1042</a> or www.example.com/help</p>',
    );
    expect(block).toEqual({
      type: 'text',
      runs: [
        { text: 'example.com/help/returns/start-a-return', href: 'https://example.com/help/returns/start-a-return?order=1042' },
        { text: ' or ' },
        { text: 'example.com/help', href: 'https://www.example.com/help' },
      ],
    });
  });

  it('decodes entities in text and hrefs', () => {
    const [block] = htmlBlocks('<p>Tom &amp; Jerry&#39;s <a href="https://example.com/?a=1&amp;b=2">link</a>&nbsp;&#x2014;</p>');
    expect(block).toEqual({
      type: 'text',
      runs: [{ text: "Tom & Jerry's " }, { text: 'link', href: 'https://example.com/?a=1&b=2' }, { text: ' —' }],
    });
  });

  it('keeps bold, italic, underline, strikethrough and code inside and around links', () => {
    const [block] = htmlBlocks('<p><strong>Note:</strong> <a href="https://x.example.com"><em>read this</em></a> <s>old</s> <u>new</u> <code>npm i</code></p>');
    expect(block).toEqual({
      type: 'text',
      runs: [
        { text: 'Note:', bold: true },
        { text: ' ' },
        { text: 'read this', href: 'https://x.example.com', italic: true },
        { text: ' ' },
        { text: 'old', strike: true },
        { text: ' ' },
        { text: 'new', underline: true },
        { text: ' ' },
        { text: 'npm i', code: true },
      ],
    });
  });

  it('collapses whitespace, keeps line breaks and splits paragraphs', () => {
    expect(htmlBlocks('\n<p>  Hello\n   there <br>  second   line </p>\n<div>Next</div>Loose text')).toEqual([
      { type: 'text', runs: [{ text: 'Hello there\nsecond line' }] },
      { type: 'text', runs: [{ text: 'Next' }] },
      { type: 'text', runs: [{ text: 'Loose text' }] },
    ]);
  });

  it('reads lists, quotes, code blocks, headings and rules', () => {
    expect(
      htmlBlocks(
        '<h3>Sources</h3><ul><li><a href="https://example.com/a">A</a></li><li>B<li>C</ul><ol><li><p>One</p></li></ol><blockquote><p>Quoted</p></blockquote><pre><code>line 1\n  line 2\n</code></pre><hr>',
      ),
    ).toEqual([
      { type: 'text', runs: [{ text: 'Sources', bold: true }] },
      {
        type: 'list',
        ordered: false,
        items: [
          [{ type: 'text', runs: [{ text: 'A', href: 'https://example.com/a' }] }],
          [{ type: 'text', runs: [{ text: 'B' }] }],
          [{ type: 'text', runs: [{ text: 'C' }] }],
        ],
      },
      { type: 'list', ordered: true, items: [[{ type: 'text', runs: [{ text: 'One' }] }]] },
      { type: 'quote', blocks: [{ type: 'text', runs: [{ text: 'Quoted' }] }] },
      { type: 'code', text: 'line 1\n  line 2' },
      { type: 'rule' },
    ]);
  });

  it('drops scripts, styles and images, and unwraps unknown tags', () => {
    expect(htmlBlocks('<p>Hi<script>alert("x")</script><style>p{}</style><img src="x.png"> <span class="c">there</span><!-- note --></p>')).toEqual([
      { type: 'text', runs: [{ text: 'Hi there' }] },
    ]);
  });

  it('survives broken markup', () => {
    expect(htmlBlocks('<p>Unclosed <a href="https://example.com">link<p>Next < 3')).toEqual([
      { type: 'text', runs: [{ text: 'Unclosed ' }, { text: 'link', href: 'https://example.com' }] },
      { type: 'text', runs: [{ text: 'Next < 3' }] },
    ]);
    expect(htmlBlocks('')).toEqual([]);
  });
});

describe('markdownBlocks', () => {
  it('links a markdown link by its label, and strips citation markers', () => {
    expect(markdownBlocks('Check the [spam folder guide](https://example.com/help/spam) [1].')).toEqual([
      {
        type: 'text',
        runs: [{ text: 'Check the ' }, { text: 'spam folder guide', href: 'https://example.com/help/spam' }, { text: '.' }],
      },
    ]);
  });

  it('shows only the label of a link still streaming', () => {
    expect(markdownBlocks('Read [the guide](https://exa', true)).toEqual([{ type: 'text', runs: [{ text: 'Read the guide' }] }]);
  });

  it('reads bold, code, lists and bare addresses', () => {
    expect(markdownBlocks('**Steps**\n\n- Open https://example.com/account\n- Run `reset`')).toEqual([
      { type: 'text', runs: [{ text: 'Steps', bold: true }] },
      {
        type: 'list',
        ordered: false,
        items: [
          [{ type: 'text', runs: [{ text: 'Open ' }, { text: 'example.com/account', href: 'https://example.com/account' }] }],
          [{ type: 'text', runs: [{ text: 'Run ' }, { text: 'reset', code: true }] }],
        ],
      },
    ]);
  });

  it('leaves links that are not http(s) or mailto as their label', () => {
    expect(markdownBlocks('[click](javascript:alert(1))')).toEqual([{ type: 'text', runs: [{ text: 'click)' }] }]);
  });
});

describe('textBlocks', () => {
  it("keeps the visitor's own addresses as typed", () => {
    expect(textBlocks('Mine: https://example.com/a/very/long/path/that/goes/on/and/on', false)).toEqual([
      {
        type: 'text',
        runs: [
          { text: 'Mine: ' },
          { text: 'https://example.com/a/very/long/path/that/goes/on/and/on', href: 'https://example.com/a/very/long/path/that/goes/on/and/on' },
        ],
      },
    ]);
    expect(linkParts('a@b.co', false)).toEqual([{ text: 'a@b.co', href: 'mailto:a@b.co' }]);
  });
});

describe('decodeEntities', () => {
  it('leaves unknown entities and replaces invalid code points', () => {
    expect(decodeEntities('&unknown; &#0; &#x110000; &lt;b&gt;')).toBe('&unknown; � � <b>');
  });
});
