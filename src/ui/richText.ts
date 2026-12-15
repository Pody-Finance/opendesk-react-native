// A reply's formatting as plain data for React Native `Text`. openDesk stores each team or AI reply
// twice: sanitized `body_html`, and `body_text` with every tag stripped. Stripping drops a link's
// address and keeps only its words ("see our returns policy"), so replies are drawn from the HTML,
// as the web widget does: paragraphs, line breaks, lists, quotes, code, bold, italic, underline,
// strikethrough and http(s) or mailto links. Anything else is unwrapped to its text, and scripts,
// styles and media are dropped. An AI answer still streaming is markdown, read here the same way.
// Addresses written out as text become links too, with short labels (see links.ts).

import { linkParts, shortLabel } from './links';

/** A stretch of text with one style. */
export interface Run {
  text: string;
  /** Opens when tapped; only https, http and mailto. */
  href?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
}

export type Block =
  | { type: 'text'; runs: Run[] }
  | { type: 'list'; ordered: boolean; items: Block[][] }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'code'; text: string }
  | { type: 'rule' };

type Style = Omit<Run, 'text'>;

interface Element {
  tag: string;
  href: string | null;
  children: Node[];
}

type Node = Element | string;

const SAFE_HREF = /^(https?:|mailto:)/i;
const ADDRESS = /^(?:https?:\/\/|www\.)\S+$/i;
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'wbr', 'col', 'area', 'base', 'source', 'track', 'embed', 'param']);
const DROP = new Set(['script', 'style', 'iframe', 'object', 'template', 'noscript', 'svg', 'math', 'form', 'button', 'textarea', 'select', 'video', 'audio', 'head', 'title']);
const BLOCKS = new Set([
  'p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'figure', 'figcaption', 'address',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'hr', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'dl', 'dt', 'dd',
]);

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', bull: '•', middot: '·', copy: '©', reg: '®', trade: '™', euro: '€', pound: '£',
  yen: '¥', cent: '¢', deg: '°', times: '×', divide: '÷', shy: '',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi, (match, entity: string) => {
    if (entity[0] === '#') {
      const code = entity[1] === 'x' || entity[1] === 'X' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);

      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '�';
    }

    return NAMED[entity.toLowerCase()] ?? match;
  });
}

function hrefOf(attributes: string): string | null {
  const match = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attributes);
  const href = match ? decodeEntities(match[1] ?? match[2] ?? match[3] ?? '').trim() : '';

  return SAFE_HREF.test(href) ? href : null;
}

const TOKEN = /<!--[\s\S]*?-->|<![^>]*>|<\/([a-z][a-z0-9-]*)\s*>|<([a-z][a-z0-9-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>|[^<]+|</gi;

/** Sanitized HTML to a tree: forgiving about unclosed paragraphs and list items, as browsers are. */
function parseTree(html: string): Element {
  const root: Element = { tag: '#root', href: null, children: [] };
  const stack: Element[] = [root];
  const top = () => stack[stack.length - 1]!;
  const closeTo = (tag: string, stopAt: string[] = []) => {
    for (let i = stack.length - 1; i > 0; i--) {
      if (stopAt.includes(stack[i]!.tag)) {
        return;
      }
      if (stack[i]!.tag === tag) {
        stack.length = i;

        return;
      }
    }
  };

  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(html); match; match = TOKEN.exec(html)) {
    const [token, closing, opening, attributes = ''] = match;
    if (closing) {
      closeTo(closing.toLowerCase());
    } else if (opening) {
      const tag = opening.toLowerCase();
      if (DROP.has(tag)) {
        if (token.endsWith('/>')) {
          continue;
        }
        // Skip the element and everything in it.
        const end = html.toLowerCase().indexOf(`</${tag}`, TOKEN.lastIndex);
        TOKEN.lastIndex = end < 0 ? html.length : html.indexOf('>', end) + 1 || html.length;
        continue;
      }
      if (tag === 'li') {
        closeTo('li', ['ul', 'ol']);
      }
      if (BLOCKS.has(tag)) {
        // A block ends the paragraph it opens in, and any link or formatting left open there.
        for (let i = stack.length - 1; i > 0; i--) {
          if (stack[i]!.tag === 'p') {
            stack.length = i;
            break;
          }
          if (BLOCKS.has(stack[i]!.tag)) {
            break;
          }
        }
      }
      const element: Element = { tag, href: tag === 'a' ? hrefOf(attributes) : null, children: [] };
      top().children.push(element);
      if (!VOID.has(tag) && !token.endsWith('/>')) {
        stack.push(element);
      }
    } else if (!token.startsWith('<!') && token !== '<') {
      top().children.push(decodeEntities(token));
    } else if (token === '<') {
      top().children.push('<');
    }
  }

  return root;
}

function textOf(node: Node): string {
  if (typeof node === 'string') {
    return node;
  }

  return node.tag === 'br' ? '\n' : node.children.map(textOf).join('');
}

/** Collapses whitespace as HTML does, joins equal styles, and turns addresses in the text into links. */
function finishRuns(runs: (Run & { br?: boolean })[]): Run[] {
  const out: Run[] = [];
  let atLineStart = true;
  for (const run of runs) {
    if (run.br) {
      const last = out[out.length - 1];
      if (last) {
        last.text = last.text.replace(/ +$/, '');
      }
      out.push({ text: '\n' });
      atLineStart = true;
      continue;
    }
    let text = run.text.replace(/[ \t\r\n\f]+/g, ' ');
    if (atLineStart || /[ \n]$/.test(out[out.length - 1]?.text ?? '')) {
      text = text.replace(/^ +/, '');
    }
    if (!text) {
      continue;
    }
    atLineStart = false;
    out.push({ ...run, text });
  }
  // Trim the block's ends.
  while (out.length && !out[out.length - 1]!.text.replace(/[ \n]+$/, '')) {
    out.pop();
  }
  if (out.length) {
    const last = out[out.length - 1]!;
    last.text = last.text.replace(/[ \n]+$/, '');
  }
  while (out.length && out[0]!.text === '\n') {
    out.shift();
  }

  return linkRuns(out.filter((run) => run.text));
}

function sameStyle(a: Run, b: Run): boolean {
  return a.href === b.href && !a.bold === !b.bold && !a.italic === !b.italic && !a.underline === !b.underline && !a.strike === !b.strike && !a.code === !b.code;
}

/** Plain stretches get their addresses and emails as links; a link that shows an address shows it shortly. */
function linkRuns(runs: Run[]): Run[] {
  const out: Run[] = [];
  const push = (run: Run) => {
    const last = out[out.length - 1];
    if (last && sameStyle(last, run)) {
      last.text += run.text;
    } else {
      out.push({ ...run });
    }
  };
  for (const run of runs) {
    if (run.href) {
      push(ADDRESS.test(run.text.trim()) && /^https?:/i.test(run.href) ? { ...run, text: shortLabel(run.href) } : run);
    } else if (run.code) {
      push(run);
    } else {
      for (const part of linkParts(run.text)) {
        push(part.href ? { ...run, text: part.text, href: part.href } : { ...run, text: part.text });
      }
    }
  }

  return out;
}

/** The blocks of an element's children, with inline content gathered into text blocks. */
function blocksOf(children: Node[], style: Style): Block[] {
  const blocks: Block[] = [];
  let runs: (Run & { br?: boolean })[] = [];
  const flush = () => {
    const finished = finishRuns(runs);
    if (finished.length) {
      blocks.push({ type: 'text', runs: finished });
    }
    runs = [];
  };

  const inline = (node: Node, current: Style) => {
    if (typeof node === 'string') {
      runs.push({ ...current, text: node });

      return;
    }
    const { tag } = node;
    if (BLOCKS.has(tag)) {
      flush();
      blocks.push(...blockOf(node, current));

      return;
    }
    if (tag === 'br') {
      runs.push({ text: '\n', br: true });

      return;
    }
    const next: Style = { ...current };
    if (tag === 'a') {
      if (node.href && !current.href) {
        next.href = node.href;
      }
    } else if (tag === 'strong' || tag === 'b') {
      next.bold = true;
    } else if (tag === 'em' || tag === 'i' || tag === 'cite') {
      next.italic = true;
    } else if (tag === 'u' || tag === 'ins') {
      next.underline = true;
    } else if (tag === 's' || tag === 'strike' || tag === 'del') {
      next.strike = true;
    } else if (tag === 'code' || tag === 'kbd' || tag === 'samp') {
      next.code = true;
    }
    node.children.forEach((child) => inline(child, next));
  };

  children.forEach((child) => inline(child, style));
  flush();

  return blocks;
}

function blockOf(element: Element, style: Style): Block[] {
  switch (element.tag) {
    case 'hr':
      return [{ type: 'rule' }];
    case 'pre': {
      const text = textOf(element).replace(/^\n/, '').replace(/\s+$/, '');

      return text ? [{ type: 'code', text }] : [];
    }
    case 'blockquote': {
      const blocks = blocksOf(element.children, style);

      return blocks.length ? [{ type: 'quote', blocks }] : [];
    }
    case 'ul':
    case 'ol': {
      const items = element.children
        .map((child) => (typeof child !== 'string' && child.tag === 'li' ? blocksOf(child.children, style) : blocksOf([child], style)))
        .filter((item) => item.length > 0);

      return items.length ? [{ type: 'list', ordered: element.tag === 'ol', items }] : [];
    }
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6':
      return blocksOf(element.children, { ...style, bold: true });
    default:
      return blocksOf(element.children, style);
  }
}

/** A reply's sanitized HTML as blocks of styled runs. */
export function htmlBlocks(html: string): Block[] {
  return html ? blocksOf(parseTree(html).children, {}) : [];
}

/** Plain text as one block, its addresses and emails as links; `shorten` labels them shortly. */
export function textBlocks(text: string, shorten = true): Block[] {
  const runs = linkParts(text, shorten).map((part): Run => (part.href ? { text: part.text, href: part.href } : { text: part.text }));

  return runs.length ? [{ type: 'text', runs }] : [];
}

// ── Streaming AI answers: markdown, as the web widget renders it ─────────────

const MARKER = /[ \t]*\[\d{1,3}(?:\s*,\s*\d{1,3})*\](?!\()/g;
const PARTIAL = /[ \t]*\[\d{0,3}(?:\s*,\s*\d{0,3})*$/;
const INLINE = /(\*\*([^*\n]+?)\*\*)|(`([^`\n]+?)`)|(\[([^\]\n]+)\]\(([^)\s]+)\))|((^|[^\w*])\*([^*\s][^*\n]*?)\*(?![\w*]))/g;
const UL = /^\s{0,3}[-*+]\s+(.*)$/;
const OL = /^\s{0,3}\d{1,3}[.)]\s+(.*)$/;
const HEAD = /^\s{0,3}#{1,6}\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const FENCE = /^\s{0,3}```/;

/** While streaming, hide a dangling `**`, backtick or half-written link until the rest arrives. */
function settle(text: string): string {
  let s = text;
  if (((s.match(/```/g) ?? []).length & 1) === 1) {
    return s;
  }
  if (((s.match(/\*\*/g) ?? []).length & 1) === 1) {
    const i = s.lastIndexOf('**');
    s = s.slice(0, i) + s.slice(i + 2);
  }
  if (((s.replace(/```/g, '').match(/`/g) ?? []).length & 1) === 1) {
    const i = s.lastIndexOf('`');
    s = s.slice(0, i) + s.slice(i + 1);
  }

  return s.replace(/\[([^\]\n]*)\]\([^)\s]*$/, '$1').replace(/\[([^\]\n]*)$/, '$1');
}

function markdownRuns(text: string, style: Style): Run[] {
  const runs: Run[] = [];
  const re = new RegExp(INLINE.source, 'g');
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) {
      runs.push({ ...style, text: text.slice(last, m.index) });
    }
    if (m[1]) {
      runs.push(...markdownRuns(m[2]!, { ...style, bold: true }));
    } else if (m[3]) {
      runs.push({ ...style, code: true, text: m[4]! });
    } else if (m[5]) {
      const href = m[7]!;
      runs.push(...markdownRuns(m[6]!, SAFE_HREF.test(href) && !style.href ? { ...style, href } : style));
    } else if (m[8]) {
      if (m[9]) {
        runs.push({ ...style, text: m[9] });
      }
      runs.push(...markdownRuns(m[10]!, { ...style, italic: true }));
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) {
    runs.push({ ...style, text: text.slice(last) });
  }

  return runs;
}

function markdownLine(lines: string[]): Run[] {
  const runs: Run[] = [];
  lines.forEach((line, index) => {
    if (index > 0) {
      runs.push({ text: '\n' });
    }
    runs.push(...markdownRuns(line, {}));
  });

  return linkRuns(runs.filter((run) => run.text));
}

/** An AI answer's markdown as blocks; `streaming` hides citation markers and markup cut off mid-stream. */
export function markdownBlocks(source: string, streaming = false): Block[] {
  let text = source.replace(/\r\n?/g, '\n').replace(MARKER, '');
  if (streaming) {
    text = settle(text.replace(PARTIAL, ''));
  }
  const lines = text.split('\n');
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    const runs = markdownLine(paragraph);
    if (runs.length) {
      blocks.push({ type: 'text', runs });
    }
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FENCE.test(line)) {
      flush();
      const code: string[] = [];
      for (i++; i < lines.length && !FENCE.test(lines[i]!); i++) {
        code.push(lines[i]!);
      }
      if (code.join('').trim()) {
        blocks.push({ type: 'code', text: code.join('\n') });
      }
      continue;
    }
    const list = UL.test(line) ? UL : OL.test(line) ? OL : null;
    if (list) {
      flush();
      const items: Block[][] = [];
      for (; i < lines.length && list.test(lines[i]!); i++) {
        items.push([{ type: 'text', runs: markdownLine([list.exec(lines[i]!)![1]!]) }]);
      }
      i--;
      blocks.push({ type: 'list', ordered: list === OL, items });
      continue;
    }
    const head = HEAD.exec(line);
    if (head) {
      flush();
      blocks.push({ type: 'text', runs: markdownLine([head[1]!]).map((run) => ({ ...run, bold: true })) });
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      const quoted: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]!); i++) {
        quoted.push(QUOTE.exec(lines[i]!)![1]!);
      }
      i--;
      blocks.push({ type: 'quote', blocks: [{ type: 'text', runs: markdownLine([quoted.join(' ')]) }] });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();

  return blocks;
}
