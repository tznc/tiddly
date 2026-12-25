/**
 * Links from a note to a place on a web page. They are ordinary URLs with a fragment directive:
 * `text=` is the standard one, so any browser scrolls to the quote. `lines=` and `asset=` are ours,
 * and browsers skip directives they do not know.
 */

/** The quoted text, or its first and last words. `prefix` and `suffix` tell equal passages apart. */
export type Quote = { start: string; end?: string; prefix?: string; suffix?: string };

export type PageRef = {
  /** The page, with its own anchor if it has one. */
  url: string;
  quote?: Quote;
  /** First and last line, from 1. */
  lines?: [number, number];
  /** Address of an image or a file on the page. */
  asset?: string;
};

const DIRECTIVE = ":~:";

/** Also escapes what `encodeURIComponent` keeps but a link's markup or the directive could end on. */
const encode = (text: string): string =>
  encodeURIComponent(text).replace(/[-!'()*~]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

const decode = (text: string): string | null => {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
};

const webUrl = (href: string): URL | null => {
  try {
    const url = new URL(href);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
};

const withoutDirective = (href: string): string => href.split(DIRECTIVE)[0].replace(/#$/, "");

/** The page's address without any anchor, or "" when it is no web address. */
export const pageUrl = (href: string): string => {
  const url = webUrl(href);
  if (!url) return "";
  url.hash = "";
  return url.href;
};

export const buildRef = ({ url, quote, lines, asset }: PageRef): string => {
  const directives: string[] = [];
  if (quote) {
    const { prefix, start, end, suffix } = quote;
    const parts = [
      ...(prefix ? [`${encode(prefix)}-`] : []),
      encode(start),
      ...(end ? [encode(end)] : []),
      ...(suffix ? [`-${encode(suffix)}`] : []),
    ];
    directives.push(`text=${parts.join(",")}`);
  }
  if (lines) directives.push(`lines=${lines[0] === lines[1] ? lines[0] : lines.join("-")}`);
  if (asset) directives.push(`asset=${encode(asset)}`);
  const base = withoutDirective(url).replace(/[[\]()|<>"\s]/g, (char) =>
    /[()]/.test(char) ? encode(char) : encodeURIComponent(char),
  );
  if (directives.length === 0) return base;
  return `${base}${base.includes("#") ? "" : "#"}${DIRECTIVE}${directives.join("&")}`;
};

const parseQuote = (value: string): Quote | undefined => {
  const parts = value.split(",");
  const prefix = parts[0].endsWith("-") ? decode((parts.shift() as string).slice(0, -1)) : undefined;
  const suffix = parts[parts.length - 1]?.startsWith("-") ? decode((parts.pop() as string).slice(1)) : undefined;
  const [start, end] = parts.map(decode);
  if (!start || parts.length > 2 || prefix === null || suffix === null || end === null) return undefined;
  return { start, ...(end && { end }), ...(prefix && { prefix }), ...(suffix && { suffix }) };
};

const parseLines = (value: string): [number, number] | undefined => {
  const match = /^(\d{1,7})(?:-(\d{1,7}))?$/.exec(value);
  if (!match) return undefined;
  const [from, to] = [Number(match[1]), Number(match[2] ?? match[1])];
  return from >= 1 && to >= from ? [from, to] : undefined;
};

/** The place a link names, or null for a link that names none. */
export const parseRef = (href: string): PageRef | null => {
  const at = href.indexOf(DIRECTIVE);
  if (at < 0 || !webUrl(href)) return null;
  const directives = href
    .slice(at + DIRECTIVE.length)
    .split("&")
    .map((part) => /^(text|lines|asset)=(.*)$/s.exec(part));
  const value = (name: string) => directives.find((part) => part?.[1] === name)?.[2] ?? "";
  const quote = parseQuote(value("text"));
  const lines = parseLines(value("lines"));
  const asset = decode(value("asset"));
  return {
    url: withoutDirective(href),
    ...(quote && { quote }),
    ...(lines && { lines }),
    ...(asset && { asset }),
  };
};

/** The page that someone typed the address of, or "" when it is no web address. */
export const typedAddress = (typed: string): string => {
  const text = typed.trim();
  if (/^https?:\/\//i.test(text)) return webUrl(text)?.href ?? "";
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(text);
  if (/\s/.test(text) || !(isLocal || /^[^/?#:@]+\.[^/?#:@]+(:\d+)?([/?#]|$)/.test(text))) return "";
  return webUrl(`${isLocal ? "http" : "https"}://${text}`)?.href ?? "";
};
