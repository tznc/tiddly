/**
 * Preload links for the fonts above the fold: Gabarito sets the h1, which is the
 * homepage's largest paint, and Figtree the body. Their file names carry a content
 * hash, so the links are added to the built HTML (plugins/preload-fonts.ts).
 */

const ABOVE_THE_FOLD = ["gabarito-latin-wght-normal-", "figtree-latin-wght-normal-"];

export const fontPreloadHrefs = (fontFiles: readonly string[]): string[] =>
  ABOVE_THE_FOLD.flatMap((prefix) => fontFiles.filter((f) => f.startsWith(prefix) && f.endsWith(".woff2"))).map(
    (f) => `/assets/fonts/${f}`,
  );

export const addFontPreloads = (html: string, hrefs: readonly string[]): string =>
  hrefs.reduce((out, href) => {
    const link = `<link rel="preload" href="${href}" as="font" type="font/woff2" crossorigin>`;
    return out.includes(link) ? out : out.replace("</head>", `${link}</head>`);
  }, html);
