// Builds the files for a pub.tiddly.app site from a wiki's tiddlers, using
// TiddlyWiki itself to render (the wiki iframe's `$tw` in the app, Node's in
// tests).
//
// Rendering happens in a fresh `$tw.Wiki` that holds only TiddlyWiki's own
// plugins, the wiki's global macros and config, and the tiddlers being
// published. Excluded tiddlers are never added, so a published page cannot
// transclude them.

import { EXCALIDRAW_TYPE } from "../wiki/plugins/tiddly-excalidraw/excalidraw-core";

export type Fields = Record<string, string | undefined>;

export type SiteOptions = {
  username: string;
  slug: string;
  mode: "static" | "interactive";
  excludeTags: string[];
  publicOrigin: string;
  /** The note visitors see first; "" for the list of pages. */
  home?: string;
  /** Rendered drawings: scene text -> SVG. */
  drawings?: Record<string, string>;
};

type TwTiddler = { fields: Record<string, unknown> };
type TwWiki = {
  filterTiddlers: (filter: string) => string[];
  getTiddler: (title: string) => TwTiddler | undefined;
  addTiddler: (fields: TwTiddler | Fields) => void;
  readPluginInfo: () => void;
  registerPluginTiddlers: (type: string) => void;
  unpackPluginTiddlers: () => void;
  renderText: (out: string, type: string, text: string, options?: { variables?: Record<string, string> }) => string;
  renderTiddler: (out: string, title: string) => string;
  makeWidget: (parser: null) => object;
};
export type Tw = { version: string; Wiki: new () => TwWiki; wiki: TwWiki };

/** An image tiddler to upload as a file. */
export type SiteImage = { path: string; tiddler: string; size: number };

/** The site's files by path, the images its pages show, and the tiddlers whose page has a note where an app-only part stood. */
export type Site = { files: Record<string, string>; images: SiteImage[]; appOnly: string[] };

export type Selection = {
  included: string[];
  excluded: { title: string; reason: string }[];
  /** Images, which are public only if an included tiddler shows them. */
  images: string[];
};

/** The image types browsers show and pub.tiddly.app serves. */
export const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/jpg": "jpg",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "image/x-icon": "ico",
};

const parseTags = (tags = "") => [...tags.matchAll(/\[\[(.*?)\]\]|(\S+)/g)].map((m) => m[1] ?? m[2]);

export const selectTiddlers = (tiddlers: Fields[], excludeTags: string[]): Selection => {
  const blocked = new Set(excludeTags.map((t) => t.toLowerCase()));
  const included: string[] = [];
  const excluded: Selection["excluded"] = [];
  const images: string[] = [];
  for (const t of tiddlers) {
    const title = t.title ?? "";
    const tag = parseTags(t.tags).find((x) => blocked.has(x.toLowerCase()));
    if (title.startsWith("$:/")) excluded.push({ title, reason: "system" });
    else if (t["draft.of"] !== undefined) excluded.push({ title, reason: "draft" });
    else if (tag) excluded.push({ title, reason: `excluded tag: ${tag.toLowerCase()}` });
    else if (t.type?.startsWith("image/")) images.push(title);
    else included.push(title);
  }
  const byTitle = (a: { title: string } | string, b: { title: string } | string) => {
    const [x, y] = [typeof a === "string" ? a : a.title, typeof b === "string" ? b : b.title];
    return x < y ? -1 : x > y ? 1 : 0;
  };
  return { included: included.sort(byTitle), excluded: excluded.sort(byTitle), images: images.sort(byTitle) };
};

/** What the app writes into a new wiki's GettingStarted note (seed_defaults in mod.rs, WELCOME_TEXT in web.rs). */
export const WELCOME_TEXTS = [
  "Welcome to your local TiddlyWiki.\n\nChanges are persisted in the selected wiki folder.",
  "Welcome to your vault.\n\nTiddly reads and writes this vault's notes directly, so it stays fully compatible with Obsidian.",
  "Welcome to your graph.\n\nTiddly reads and writes this graph's pages directly, so it stays fully compatible with Logseq.",
  "Welcome to Tiddly.\n\nThis wiki is kept in this browser. Use Save to account to keep it safe and open it on your other devices.",
];

/** The published notes that `$:/DefaultTiddlers` opens, without an unedited welcome note. */
const defaultNotes = (tw: Tw, tiddlers: Fields[], included: string[]): string[] => {
  const isPublic = new Set(included);
  const w = new tw.Wiki();
  for (const t of tiddlers) {
    const title = t.title ?? "";
    if (title === "GettingStarted" && WELCOME_TEXTS.includes(t.text?.trim() ?? "")) isPublic.delete(title);
    if (isPublic.has(title) || SUPPORT_TITLE.test(title)) w.addTiddler(t);
  }
  const filter = tiddlers.find((t) => t.title === "$:/DefaultTiddlers")?.text ?? "";
  return w.filterTiddlers(filter).filter((title) => isPublic.has(title));
};

export const defaultHome = (tw: Tw, tiddlers: Fields[], included: string[]): string =>
  defaultNotes(tw, tiddlers, included)[0] ?? "";

// Lowercase letters and digits (any script) joined by hyphens.
const slugOf = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");

export const pageSlugs = (titles: string[]) => {
  const slugs = new Map<string, string>();
  const used = new Set(["index", "404", "style", "sitemap"]);
  for (const title of titles) {
    const base = slugOf(title) || "page";
    let slug = base;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    slugs.set(title, slug);
  }
  return slugs;
};

// TiddlyWiki's own plugins only: app plugins need the Tauri bridge.
const PORTABLE_PLUGIN = /^\$:\/(core|plugins\/tiddlywiki\/[^/]+|themes\/tiddlywiki\/[^/]+|languages\/[^/]+)$/;
// What shows the words of cloze deletions, in Markdown notes too.
const CLOZE_SUPPORT = [
  "$:/plugins/tauri-shim/cloze-rule.js",
  "$:/plugins/tauri-shim/cloze-markdown.js",
  "$:/plugins/tauri-shim/cloze-styles",
  "$:/config/markdown/renderWikiTextPragma",
];
const SUPPORT_TAGS = new Set(["$:/tags/Macro", "$:/tags/Global"]);
const SUPPORT_TITLE = /^\$:\/(SiteTitle|SiteSubtitle|DefaultTiddlers|palette|config\/|language|theme$)/;

const APP_ONLY_TEXT = "This part only works in the Tiddly app.";
const APP_ONLY = `<span class="tiddly-app-only">${APP_ONLY_TEXT}</span>`;

// A drawing as wikitext that shows its picture, or a note when it could not be rendered. Links
// go: they do not work inside a picture, and one may name a tiddler that is left out.
const drawingPicture = (drawings: SiteOptions["drawings"], scene = "") => {
  const svg = drawings?.[scene]?.replace(/<\/?a\b(?:"[^"]*"|[^">])*>/g, "");
  return svg ? `<img alt=<<currentTiddler>> src="data:image/svg+xml,${encodeURIComponent(svg)}">` : APP_ONLY;
};

const renderWiki = (tw: Tw, tiddlers: Fields[], included: Set<string>, { excludeTags, drawings }: SiteOptions) => {
  const w = new tw.Wiki();
  for (const title of tw.wiki.filterTiddlers("[all[tiddlers]has[plugin-type]]")) {
    const t = tw.wiki.getTiddler(title);
    if (t && PORTABLE_PLUGIN.test(title) && t.fields.platform !== "server") w.addTiddler(t);
  }
  w.readPluginInfo();
  w.registerPluginTiddlers("plugin");
  w.registerPluginTiddlers("theme");
  w.registerPluginTiddlers("language");
  w.unpackPluginTiddlers();
  for (const title of CLOZE_SUPPORT) {
    const t = tw.wiki.getTiddler(title);
    if (t) w.addTiddler(t);
  }
  const blocked = new Set(excludeTags.map((t) => t.toLowerCase()));
  for (const t of tiddlers) {
    const title = t.title ?? "";
    const tags = parseTags(t.tags);
    const support = title.startsWith("$:/") && (SUPPORT_TITLE.test(title) || tags.some((x) => SUPPORT_TAGS.has(x)));
    if ((included.has(title) || support) && !tags.some((x) => blocked.has(x.toLowerCase())))
      w.addTiddler(
        t.type === EXCALIDRAW_TYPE ? { ...t, type: "text/vnd.tiddlywiki", text: drawingPicture(drawings, t.text) } : t,
      );
  }
  return w;
};

const WITH_GLOBALS = "\\import [subfilter{$:/core/config/GlobalImportFilter}]\n";
// The trailing newline makes TiddlyWiki parse the widget as a block.
const renderBody = (w: TwWiki, title: string) =>
  w.renderText(
    "text/html",
    "text/vnd.tiddlywiki",
    `${WITH_GLOBALS}<$transclude tiddler=<<currentTiddler>> mode="block"/>\n`,
    {
      variables: { currentTiddler: title },
    },
  );

// The app's own widgets need its page and bridge, and read its live wiki, where
// tiddlers left out of the site still exist. A site shows a note in their place.
const APP_WIDGET = /^(tiddly-|excalidraw$)/;

type WidgetClass = new (node: object, options: object) => object;

// Renders every page, and returns the app widgets it met.
const renderPages = (w: TwWiki, titles: string[]) => {
  const widget = Object.getPrototypeOf(w.makeWidget(null)) as { widgetClasses: Record<string, WidgetClass> };
  const classes = widget.widgetClasses;
  const appWidgets = new Set<string>();
  const note = {
    type: "element",
    tag: "span",
    attributes: { class: { name: "class", type: "string", value: "tiddly-app-only" } },
    children: [{ type: "text", text: APP_ONLY_TEXT }],
  };
  function AppOnly(_node: object, options: object) {
    return new classes.element(note, options);
  }
  widget.widgetClasses = new Proxy(classes, {
    get: (all, name: string) => {
      if (!APP_WIDGET.test(name)) return all[name];
      appWidgets.add(name);
      return AppOnly;
    },
  });
  try {
    const pages = new Map(
      titles.map((title) => {
        try {
          return [title, renderBody(w, title)];
        } catch {
          return [title, `<p>${APP_ONLY}</p>`];
        }
      }),
    );
    return { pages, appWidgets, appOnly: titles.filter((title) => pages.get(title)!.includes(APP_ONLY)) };
  } finally {
    widget.widgetClasses = classes;
  }
};

// An interactive wiki runs without the app's plugins, so it brings its own notes.
const appOnlyModule = (names: Set<string>): Fields => ({
  title: "$:/tiddly/app-only.js",
  type: "application/javascript",
  "module-type": "widget",
  text: `const { widget: Widget } = require("$:/core/modules/widgets/widget.js");
class AppOnly extends Widget {
  render(parent, nextSibling) {
    const note = this.document.createElement("em");
    note.textContent = ${JSON.stringify(APP_ONLY_TEXT)};
    parent.insertBefore(note, nextSibling);
    this.domNodes.push(note);
  }
}
for (const name of ${JSON.stringify([...names])}) exports[name] = AppOnly;
`,
});

// Stands for the way from a page to the site's root, until the page is written.
const ROOT = "tiddly-site:/";

// Adds the images that the included tiddlers show to `w`, as links to files.
// Rendering without any image finds them: a tiddler asks for its images by title,
// and a filter cannot list an image that only a left-out tiddler uses.
const addImages = (w: TwWiki, tiddlers: Fields[], { included, images }: Selection, root: string) => {
  if (images.length === 0) return [];
  const asked = new Set<string>();
  const { getTiddler } = w;
  w.getTiddler = (title) => {
    asked.add(title);
    return getTiddler.call(w, title);
  };
  renderPages(w, included);
  w.getTiddler = getTiddler;

  const used = images.filter((title) => asked.has(title));
  const slugs = pageSlugs(used);
  const uploads: SiteImage[] = [];
  for (const title of used) {
    const { _size, ...image } = tiddlers.find((t) => t.title === title)!;
    const extension = IMAGE_EXTENSIONS[image.type ?? ""];
    const path = `images/${slugs.get(title)}.${extension}`;
    const elsewhere = image._canonical_uri;
    if (!elsewhere && !extension) continue;
    if (!elsewhere) uploads.push({ path, tiddler: title, size: Number(_size ?? 0) });
    w.addTiddler({ ...image, text: "", _canonical_uri: elsewhere ?? root + path });
  }
  return uploads;
};

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// Plain text from rendered HTML; tags become spaces so blocks don't run together.
const plainText = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

const describe = (html: string) => {
  const text = plainText(html);
  if (text.length <= 160) return text;
  return `${text.slice(0, 157).replace(/\s+\S*$/, "")}…`;
};

// Links name a heading in several ways ("My Section", "my-section"), so compare letters and digits only.
const headingKey = (text: string) => slugOf(text).replace(/-/g, "");

// TiddlyWiki renders internal links as href="#<title>"; point them at pages,
// keep links to a footnote or heading on the same page, and unlink the rest.
const relink = (html: string, slugs: Map<string, string>, rel: string) => {
  const ids = new Set([...html.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]));
  const headings = new Map<string, string>();
  const body = html.replace(/<(h[1-6])([^>]*)>([\s\S]*?)<\/\1>/g, (heading, tag, attrs, inner) => {
    const text = plainText(inner);
    const own = attrs.match(/\sid="([^"]*)"/)?.[1];
    const id = own ?? slugOf(text);
    if (!id || (!own && ids.has(id))) return heading;
    ids.add(id);
    headings.set(headingKey(text), id);
    return own ? heading : `<${tag} id="${id}"${attrs}>${inner}</${tag}>`;
  });
  return body.replace(/<a ([^>]*?)href="#([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g, (_m, pre, target, post, inner) => {
    let title: string;
    try {
      title = decodeURIComponent(target);
    } catch {
      title = target;
    }
    const slug = slugs.get(title);
    if (slug) return `<a ${pre}href="${rel}${slug}/"${post}>${inner}</a>`;
    const id = ids.has(escapeHtml(title)) ? escapeHtml(title) : headings.get(headingKey(title));
    if (!id) return `<span class="tc-tiddlylink-missing">${inner}</span>`;
    return `<a ${pre.replace("tc-tiddlylink-missing", "")}href="#${id}"${post}>${inner}</a>`;
  });
};

const STYLE = `body{margin:0;font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1c1d21;background:#fff}
header,main,footer{max-width:46rem;margin:0 auto;padding:1rem 1.25rem}
header{border-bottom:1px solid #e4e6ea}header a{font-weight:600;color:inherit;text-decoration:none}
footer{color:#6b7080;font-size:.875rem;border-top:1px solid #e4e6ea}
a{color:#1e66f5}img{max-width:100%}pre{overflow:auto;background:#f6f7f9;padding:.75rem;border-radius:6px}
.tc-tiddlylink-missing{font-style:italic}.tiddly-app-only{padding:.1rem .5rem;border:1px dashed;border-radius:6px;font-size:.875rem}nav ul{padding-left:1.25rem}
@media (prefers-color-scheme:dark){body{color:#e6e7ea;background:#16171b}header,footer{border-color:#2c2e35}a{color:#8aadf4}pre{background:#202228}}
`;

const page = (o: {
  title: string;
  siteTitle: string;
  description: string;
  canonical: string;
  css: string;
  home: string;
  body: string;
}) =>
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(o.title === o.siteTitle ? o.siteTitle : `${o.title} · ${o.siteTitle}`)}</title>
<meta name="description" content="${escapeHtml(o.description)}">
<link rel="canonical" href="${o.canonical}">
<meta property="og:title" content="${escapeHtml(o.title)}">
<meta property="og:description" content="${escapeHtml(o.description)}">
<meta property="og:url" content="${o.canonical}">
<link rel="stylesheet" href="${o.css}">
</head>
<body>
<header><a href="${o.home}">${escapeHtml(o.siteTitle)}</a></header>
<main>
${o.body.replaceAll(ROOT, o.home)}
</main>
<footer>Published with <a href="https://tiddly.app">Tiddly</a></footer>
</body>
</html>
`;

const siteTitleOf = (tiddlers: Fields[], options: SiteOptions) =>
  tiddlers.find((t) => t.title === "$:/SiteTitle")?.text?.trim() || options.slug;

export const buildStaticSite = (tw: Tw, tiddlers: Fields[], options: SiteOptions): Site => {
  const selection = selectTiddlers(tiddlers, options.excludeTags);
  const { included } = selection;
  const w = renderWiki(tw, tiddlers, new Set(included), options);
  const images = addImages(w, tiddlers, selection, ROOT);
  const { pages, appOnly } = renderPages(w, included);
  const slugs = pageSlugs(included);
  const base = `${options.publicOrigin}/${options.username}/${options.slug}/`;
  const siteTitle = siteTitleOf(tiddlers, options);
  const files: Record<string, string> = { "style.css": STYLE };

  for (const [title, html] of pages) {
    const slug = slugs.get(title)!;
    const body = relink(html, slugs, "../");
    files[`${slug}/index.html`] = page({
      title,
      siteTitle,
      description: describe(html),
      canonical: `${base}${slug}/`,
      css: "../style.css",
      home: "../",
      body: `<article>\n<h1>${escapeHtml(title)}</h1>\n${body}\n</article>`,
    });
  }

  const wanted = options.home ?? defaultHome(tw, tiddlers, included);
  const home = slugs.has(wanted) ? wanted : "";
  const nav = `<nav>\n<h2>Pages</h2>\n<ul>\n${included
    .map((t) => `<li><a href="${slugs.get(t)}/">${escapeHtml(t)}</a></li>`)
    .join("\n")}\n</ul>\n</nav>`;
  const homeHtml = home ? pages.get(home)! : "";
  const homeBody = home ? `<article>\n${relink(homeHtml, slugs, "")}\n</article>\n` : "";
  files["index.html"] = page({
    title: siteTitle,
    siteTitle,
    description: home ? describe(homeHtml) : siteTitle,
    canonical: base,
    css: "style.css",
    home: "",
    body: homeBody + nav,
  });

  const root = `/${options.username}/${options.slug}/`;
  files["404.html"] = page({
    title: "Page not found",
    siteTitle,
    description: "This page does not exist.",
    canonical: base,
    css: `${root}style.css`,
    home: root,
    body: `<h1>Page not found</h1>\n<p><a href="${root}">Go to ${escapeHtml(siteTitle)}</a></p>`,
  });

  const urls = [base, ...included.map((t) => `${base}${slugs.get(t)}/`)];
  files["sitemap.xml"] = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `<url><loc>${escapeHtml(u)}</loc></url>`).join("\n")}
</urlset>
`;
  return { files, images, appOnly };
};

// `coreJs` is the external core the app's wiki loads (/wiki/tiddlywikicore-<v>.js);
// in Node it can be rendered instead.
export const buildInteractiveSite = (tw: Tw, tiddlers: Fields[], options: SiteOptions, coreJs?: string): Site => {
  const selection = selectTiddlers(tiddlers, options.excludeTags);
  const { included } = selection;
  const w = renderWiki(tw, tiddlers, new Set(included), options);
  const images = addImages(w, tiddlers, selection, "");
  const { appWidgets, appOnly } = renderPages(w, included);
  if (appWidgets.size) w.addTiddler(appOnlyModule(appWidgets));
  const defaults = defaultNotes(tw, tiddlers, included);
  const home = options.home ?? defaults[0];
  const open = home === defaults[0] ? defaults : included.filter((t) => t === home);
  w.addTiddler({ title: "$:/DefaultTiddlers", text: open.map((t) => `[[${t}]]`).join(" ") });
  // With no note open, the sidebar lists the notes instead of an empty "Open" tab.
  if (open.length === 0) w.addTiddler({ title: "$:/config/DefaultSidebarTab", text: "$:/core/ui/SideBar/Recent" });
  const files = {
    "index.html": w.renderTiddler("text/plain", "$:/core/save/offline-external-js"),
    [`tiddlywikicore-${tw.version}.js`]:
      coreJs ?? tw.wiki.renderTiddler("text/plain", "$:/core/templates/tiddlywiki5.js"),
  };
  return { files, images, appOnly };
};
