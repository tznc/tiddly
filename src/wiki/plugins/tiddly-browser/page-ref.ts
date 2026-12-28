/**
 * Links from a note to a place on a web page. They are ordinary URLs with a fragment directive:
 * `text=` is the standard one, so any browser scrolls to the quote. `asset=` is ours, and
 * browsers skip directives they do not know.
 */

/** The quoted text, or its first and last words. `prefix` and `suffix` tell equal passages apart. */
export type Quote = { start: string; end?: string; prefix?: string; suffix?: string };

export type PageRef = {
  /** The page, with its own anchor if it has one. */
  url: string;
  quote?: Quote;
  /** Address of an image or a file on the page. */
  asset?: string;
};

const DIRECTIVE = ":~:";

/** A cut by length can leave half of an emoji or rare character at an end, which no address or file name takes. */
export const trimHalves = (text: string): string => text.replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, "");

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

/** A user name in an address can pass for the site, and a password must not reach a note. */
export const withoutUser = (href: string): string => {
  const url = webUrl(href);
  if (!url || !(url.username || url.password)) return href;
  url.username = url.password = "";
  return url.href;
};

/** The page's address without any anchor, or "" when it is no web address. */
export const pageUrl = (href: string): string => {
  const url = webUrl(withoutUser(href));
  if (!url) return "";
  url.hash = "";
  return url.href;
};

/** Reads the characters that a reference escapes the same, encoded or not. */
const oneSpelling = (text: string): string =>
  text.replace(/%(28|29|5B|5D|7B|7C|7D)/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

/** `pageUrl` in one spelling, whether or not a link's markup has encoded it. Only for comparing. */
export const pageKey = (href: string): string => oneSpelling(pageUrl(href));

/** `pageKey` with the route (`#/…`, `#!…`) of a single-page app, which shows another page for each. */
export const routeUrl = (href: string): string => {
  const hash = webUrl(withoutDirective(href))?.hash ?? "";
  return pageKey(href) + (/^#(\/.|!)/.test(hash) ? oneSpelling(hash) : "");
};

/** The directive is there even when empty: that is what makes a link a reference to the page. */
export const buildRef = ({ url, quote, asset }: PageRef): string => {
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
  if (asset) directives.push(`asset=${encode(withoutUser(asset))}`);
  const plain = withoutDirective(withoutUser(url));
  // The brackets of an IPv6 host are part of the address: encoded, it does not open.
  const host = /^https?:\/\/\[[\da-f:.]+\]/i.exec(plain)?.[0] ?? "";
  const rest = plain
    .slice(host.length)
    .replace(/[[\]{}()|<>"\s]/g, (char) => (/[()]/.test(char) ? encode(char) : encodeURIComponent(char)));
  // Without a path, the bracket of the host would end a wikitext or Org link early.
  const base = host + (host && !rest ? "/" : rest);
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

/** The place a link names, or null for a link that names none. */
export const parseRef = (href: string): PageRef | null => {
  const at = href.indexOf(DIRECTIVE);
  if (at < 0 || !webUrl(href)) return null;
  const directives = href
    .slice(at + DIRECTIVE.length)
    .split("&")
    .map((part) => /^(text|asset)=(.*)$/s.exec(part));
  const value = (name: string) => directives.find((part) => part?.[1] === name)?.[2] ?? "";
  const quote = parseQuote(value("text"));
  const asset = decode(value("asset"));
  return {
    url: withoutDirective(href),
    ...(quote && { quote }),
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
