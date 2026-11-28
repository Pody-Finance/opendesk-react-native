// Addresses in a reply as short links, as openDesk's web widget shows them. A reply often writes an
// address out in full ("https://example.com/help/returns/start?order=1042&lang=en"): not tappable,
// and long in a narrow chat. In the text:
// - an address (https://, http://, www.) or an email becomes a link;
// - an address shows a short label: its host and its path when that is short, else the path's
//   first segments ("example.com/help/shipping", "example.com/help/returns/…").
// The sentence's punctuation right after an address stays text. Only the display changes.

export type TextPart = { text: string; href?: undefined } | { text: string; href: string };

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,24}\b/g;
const TRAILING = /[.,;:!?…'"»)\]}]$/;
const MAX = 40;

/** The address without the punctuation that ends the sentence around it. */
export function trimUrl(raw: string): string {
  let url = raw;
  while (url && TRAILING.test(url)) {
    // Keep a closing parenthesis the address opened: "…/wiki/Lamp_(design)".
    if (url.endsWith(')') && (url.match(/\(/g) ?? []).length >= (url.match(/\)/g) ?? []).length) {
      break;
    }
    url = url.slice(0, -1);
  }

  return url;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Splits `https://host/path?query#hash` without `URL`, which React Native only partly implements. */
function parse(href: string): { protocol: string; host: string; path: string } | null {
  const match = /^([a-z][a-z0-9+.-]*:)\/\/([^/?#\s]+)([^?#\s]*)/i.exec(href);
  if (!match) {
    return null;
  }
  const host = match[2]!.replace(/^[^@]*@/, '').replace(/:\d+$/, '').toLowerCase();

  return { protocol: match[1]!.toLowerCase(), host, path: match[3] ?? '' };
}

/** A short label for an address: its host, with its path when that is short, else the path's first segments. */
export function shortLabel(href: string): string {
  const url = parse(href);
  if (!url) {
    return href.length > MAX ? `${href.slice(0, MAX - 2)}…` : href;
  }
  const host = url.host.replace(/^www\./i, '');
  const path = decode(url.path).replace(/\/+$/, '');
  if (!path) {
    return host;
  }
  const full = `${host}${path}`;
  if (full.length <= MAX) {
    return full;
  }
  // As many leading segments as fit, then an ellipsis.
  let short = host;
  for (const segment of path.split('/').filter(Boolean)) {
    if (`${short}/${segment}/…`.length > MAX) {
      break;
    }
    short = `${short}/${segment}`;
  }

  return `${short}/…`;
}

function hrefOf(raw: string): string {
  return /^www\./i.test(raw) ? `https://${raw}` : raw;
}

/** A web address with a real host: "www." or "https://localhost" alone stays text. */
function isWebAddress(href: string): boolean {
  const url = parse(href);

  return url !== null && /^https?:$/.test(url.protocol) && /^[^.]+(?:\.[^.]+)+$/.test(url.host);
}

/**
 * The text's addresses and emails as links, the rest as plain text. With `shorten`, an address
 * shows a short label; without it, exactly as written.
 */
export function linkParts(text: string, shorten = true): TextPart[] {
  if (!text || !/https?:|www\.|@/i.test(text)) {
    return text ? [{ text }] : [];
  }
  const hits: { start: number; end: number; href: string; label: string }[] = [];
  // exec loops rather than matchAll, which older Hermes builds lack.
  const urls = new RegExp(URL_RE.source, 'gi');
  for (let match = urls.exec(text); match; match = urls.exec(text)) {
    const raw = trimUrl(match[0]);
    const href = hrefOf(raw);
    if (isWebAddress(href)) {
      hits.push({ start: match.index, end: match.index + raw.length, href, label: shorten ? shortLabel(href) : raw });
    }
  }
  const emails = new RegExp(EMAIL_RE.source, 'g');
  for (let match = emails.exec(text); match; match = emails.exec(text)) {
    const start = match.index;
    const end = start + match[0].length;
    if (!hits.some((hit) => start < hit.end && end > hit.start)) {
      hits.push({ start, end, href: `mailto:${match[0]}`, label: match[0] });
    }
  }
  hits.sort((a, b) => a.start - b.start);

  const parts: TextPart[] = [];
  let at = 0;
  for (const hit of hits) {
    if (hit.start < at) {
      continue;
    }
    if (hit.start > at) {
      parts.push({ text: text.slice(at, hit.start) });
    }
    parts.push({ text: hit.label, href: hit.href });
    at = hit.end;
  }
  if (at < text.length) {
    parts.push({ text: text.slice(at) });
  }

  return parts;
}
