/**
 * Anki card HTML comes from the user's collection and can hold scripts, so it is shown in an
 * iframe with an empty `sandbox` and a CSP that allows only inline styles and `data:` media.
 * Media files are fetched through AnkiConnect and swapped in as `data:` URLs.
 */

const SRC = /\bsrc=(["'])(.*?)\1/g;
const CSP = "default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'; font-src data:";

/** Local media file names the HTML refers to, each once. */
export function mediaNames(html: string): string[] {
  const names = new Set<string>();
  for (const match of html.matchAll(SRC)) {
    const name = match[2]!;
    if (name && !/^[a-z][a-z0-9+.-]*:/i.test(name)) names.add(name);
  }
  return [...names];
}

/** The HTML with each media file in `urls` replaced by its data URL. */
export function inlineMedia(html: string, urls: Record<string, string>): string {
  return html.replace(SRC, (whole, quote: string, name: string) =>
    urls[name] ? `src=${quote}${urls[name]}${quote}` : whole,
  );
}

/** A standalone document for a card side, for an iframe's `srcdoc`. */
export function cardDocument(html: string, css: string): string {
  const safeCss = css.replace(/<\/style/gi, "<\\/style");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><style>body{margin:0;padding:12px;}${safeCss}</style></head><body><div class="card">${html}</div></body></html>`;
}
