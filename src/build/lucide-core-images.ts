import fs from "node:fs";
import path from "node:path";

/**
 * Lucide replacements for every `$:/core/images/*` shadow tiddler. The
 * tiddly-theme pack ships them, and a theme's shadows win over core's, so all
 * TiddlyWiki UI (toolbars, page controls, editor toolbar) draws lucide icons.
 *
 * Keys are core image names; values are lucide icon file names. `null` is the
 * blank image. Lucide has no Discord, Gitter or Mastodon icon, so those get a
 * generic one.
 */
export const CORE_IMAGE_ICONS: Record<string, string | null> = {
  "add-comment": "message-square-plus",
  "advanced-search-button": "text-search",
  "auto-height": "unfold-vertical",
  blank: null,
  bold: "bold",
  "cancel-button": "circle-x",
  "chevron-down": "chevron-down",
  "chevron-left": "chevron-left",
  "chevron-right": "chevron-right",
  "chevron-up": "chevron-up",
  "clone-button": "copy",
  "close-all-button": "list-x",
  "close-button": "x",
  "close-others-button": "copy-minus",
  "copy-clipboard": "clipboard-copy",
  "delete-button": "trash-2",
  discord: "message-circle",
  "done-button": "check",
  "down-arrow": "arrow-down",
  "download-button": "download",
  "edit-button": "pencil",
  erase: "eraser",
  excise: "scissors",
  "export-button": "share",
  file: "file",
  "fixed-height": "fold-vertical",
  "fold-all-button": "chevrons-down-up",
  "fold-button": "chevron-up",
  "fold-others-button": "list-collapse",
  folder: "folder",
  "full-screen-button": "maximize",
  github: "github",
  gitter: "message-square",
  globe: "globe",
  "heading-1": "heading-1",
  "heading-2": "heading-2",
  "heading-3": "heading-3",
  "heading-4": "heading-4",
  "heading-5": "heading-5",
  "heading-6": "heading-6",
  help: "circle-question-mark",
  "home-button": "house",
  "import-button": "import",
  "info-button": "info",
  "input-button": "text-cursor-input",
  italic: "italic",
  language: "languages",
  "layout-button": "panels-top-left",
  "left-arrow": "arrow-left",
  "line-width": "move-horizontal",
  link: "link",
  linkify: "link-2",
  "list-bullet": "list",
  "list-number": "list-ordered",
  list: "list",
  "locked-padlock": "lock",
  mail: "mail",
  mastodon: "at-sign",
  "menu-button": "menu",
  "minus-button": "minus",
  "mono-block": "square-code",
  "mono-line": "code",
  "network-activity": "activity",
  "new-button": "plus",
  "new-here-button": "file-plus",
  "new-image-button": "image-plus",
  "new-journal-button": "calendar-plus",
  opacity: "blend",
  "open-window": "external-link",
  "options-button": "settings",
  paint: "paintbrush",
  palette: "palette",
  "permalink-button": "link",
  "permaview-button": "share-2",
  picture: "image",
  "plugin-generic-language": "languages",
  "plugin-generic-plugin": "puzzle",
  "plugin-generic-theme": "palette",
  "plus-button": "plus",
  "preview-closed": "eye-off",
  "preview-open": "eye",
  "print-button": "printer",
  quote: "quote",
  "refresh-button": "refresh-cw",
  "right-arrow": "arrow-right",
  "rotate-left": "rotate-ccw",
  "save-button-dynamic": "save",
  "save-button": "save",
  size: "scaling",
  spiral: "loader-circle",
  stamp: "stamp",
  "standard-layout": "layout-template",
  "star-filled": "star",
  "storyview-classic": "rows-3",
  "storyview-pop": "layers",
  "storyview-zoomin": "zoom-in",
  strikethrough: "strikethrough",
  subscript: "subscript",
  superscript: "superscript",
  "tag-button": "tag",
  "theme-button": "swatch-book",
  "timestamp-off": "timer-off",
  "timestamp-on": "clock",
  tip: "lightbulb",
  transcludify: "braces",
  twitter: "twitter",
  underline: "underline",
  "unfold-all-button": "chevrons-up-down",
  "unfold-button": "chevron-down",
  "unlocked-padlock": "lock-open",
  "up-arrow": "arrow-up",
  video: "video",
  warning: "triangle-alert",
};

type IconNode = Array<[string, Record<string, string>]>;

const lucideIconsDir = path.join(process.cwd(), "node_modules/lucide-react/dist/esm/icons");

/** Reads the `__iconNode` literal from lucide-react's per-icon ES module. */
const readIconNode = (icon: string): IconNode => {
  const source = fs.readFileSync(path.join(lucideIconsDir, `${icon}.js`), "utf8");
  const literal = source.match(/const __iconNode = (\[[\s\S]*?\]);\n/)?.[1];
  if (!literal) throw new Error(`lucide icon has no __iconNode: ${icon}`);
  return new Function(`return ${literal}`)() as IconNode;
};

const escapeAttr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** The icon's child elements, wrapped in a group that turns off TiddlyWiki's svg fill. */
export const lucideIconMarkup = (icon: string): string => {
  const children = readIconNode(icon)
    .map(([tag, attrs]) => {
      const rendered = Object.entries(attrs)
        .filter(([name]) => name !== "key")
        .map(([name, value]) => ` ${name}="${escapeAttr(String(value))}"`)
        .join("");
      return `<${tag}${rendered}/>`;
    })
    .join("");
  return `<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${children}</g>`;
};

const svg = (name: string, body: string) =>
  `<svg width=<<size>> height=<<size>> class="tc-image-${name} tc-image-button tc-image-lucide" viewBox="0 0 24 24">${body}</svg>`;

const DIRTY_DOT = '<circle cx="19" cy="5" r="4" fill="currentColor" stroke="none"/>';

const imageBody = (name: string, icon: string | null): string => {
  if (icon === null) return "";
  const markup = lucideIconMarkup(icon);
  if (name === "save-button-dynamic") {
    return `<g class="tc-image-save-button-dynamic-clean">${markup}</g><g class="tc-image-save-button-dynamic-dirty">${markup}${DIRTY_DOT}</g>`;
  }
  if (name === "network-activity") {
    return `<g class={{{ [{$:/state/http-requests}match[0]then[]else[tc-network-activity-background]] }}}>${markup}</g>`;
  }
  return markup;
};

/** Shadow tiddlers for the tiddly-theme pack, one per core image. */
export const lucideCoreImageTiddlers = (): Array<Record<string, string>> =>
  Object.entries(CORE_IMAGE_ICONS).map(([name, icon]) => ({
    title: `$:/core/images/${name}`,
    tags: "$:/tags/Image",
    text: `\\parameters (size:"22pt")\n${svg(name, imageBody(name, icon))}`,
  }));
