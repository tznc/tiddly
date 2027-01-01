/** Turns a workshop draft into a user plugin pack, and back. */
import { buildPack, packTitle } from "../../template-src/plugin-write";
import type { Asset } from "./assets";
import { compileJsx, type CompileResult, IMPORTS } from "./compile";

type Fields = Record<string, string>;

export interface WorkshopDraft {
  /** The pack is `$:/plugins/user/<slug>` and its widget is `<$user-<slug>/>`. */
  slug: string;
  name: string;
  description: string;
  /** JSX, kept in the pack so the workshop can open it again. */
  source: string;
  /** Adds a link to the plugin's page to the sidebar. */
  sidebar: boolean;
  /** Files the component reads from its `assets` prop. CSS files apply by themselves. */
  assets: Asset[];
}

export const slugify = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "plugin";

/** The user prefix keeps a plugin named "List" from replacing the core `<$list>` widget. */
export const widgetName = (slug: string) => `user-${slug}`;

export const pageTitle = (slug: string) => `$:/plugins/user/${slug}/page`;

const assetPrefix = (slug: string) => `$:/plugins/user/${slug}/assets/`;
const stylePrefix = (slug: string) => `$:/plugins/user/${slug}/styles/`;

/** Keeps a stylesheet to the plugin's own elements. A stray brace must not let it out, nor reach the next one. */
const scopeCss = (slug: string, css: string) => {
  let depth = 0;
  const balanced = css.replace(
    /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|[{}]/g,
    (part) => {
      if (part.startsWith("/*")) return part.length > 3 && part.endsWith("*/") ? part : `${part}*/`;
      if (part === "{") depth++;
      if (part === "}" && depth-- === 0) {
        depth = 0;
        return "";
      }
      return part;
    },
  );
  return `@scope ([data-plugin-assets=${JSON.stringify(assetPrefix(slug))}]) {\n${balanced}${"}".repeat(depth)}\n}`;
};

const README = `Made in the Tiddly plugin workshop. It needs the Tiddly app: in another TiddlyWiki it shows nothing.

https://tiddly.app
`;

export const innerTiddlers = (fields: Fields | undefined): Record<string, Fields> => {
  try {
    return (JSON.parse(fields?.text ?? "") as { tiddlers?: Record<string, Fields> }).tiddlers ?? {};
  } catch {
    return {};
  }
};

/** Titles of what the pack holds besides the tiddlers the workshop writes. The editor does not show it. */
export const extraTitles = (fields: Fields, slug: string) => {
  const own = `${packTitle(slug)}/`;
  return Object.entries(innerTiddlers(fields))
    .filter(([title, inner]) => {
      const name = title.startsWith(own) ? title.slice(own.length) : "";
      // Update keeps a readme as it is, so one that can run or style the wiki counts.
      if (name === "readme") return "module-type" in inner || "tags" in inner;
      return !/^(source\.jsx|widget\.js|page|nav)$|^(assets|styles)\//.test(name);
    })
    .map(([title]) => title);
};

export const withoutTiddlers = (fields: Fields, slug: string, titles: string[]): Fields => {
  const tiddlers = innerTiddlers(fields);
  for (const title of titles) delete tiddlers[title];
  return { ...buildPack(fields, { slug, replace: true }), text: JSON.stringify({ tiddlers }, null, 1) };
};

const KIT_TITLE = "$:/plugins/tiddly-app-ui/kit.js";

const moduleText = (slug: string, code: string) => {
  const imports = Object.entries(IMPORTS).map(([name, expression]) => `${JSON.stringify(name)}: ${expression}`);
  const widget = JSON.stringify(widgetName(slug));
  // Without the kit (another TiddlyWiki, or a kit that is off) a failed `require` would stop the whole wiki.
  return `// Compiled from source.jsx by the Tiddly workshop.
var kit = $tw.modules.titles["${KIT_TITLE}"] && require("${KIT_TITLE}");
if (kit) {
var plugin = {};
(function (exports, require) {
${code}
})(plugin, function (name) {
  return { ${imports.join(", ")} }[name];
});
var base = require("$:/core/modules/widgets/widget.js").widget;
exports[${widget}] = kit.widget(base, plugin.default, ${JSON.stringify(assetPrefix(slug))});
Object.keys(plugin).forEach(function (name) {
  if (typeof plugin[name] !== "function" || !/^[A-Z]/.test(name)) return;
  exports[${widget} + "." + name] = kit.widget(base, plugin[name], ${JSON.stringify(assetPrefix(slug))});
});
}
`;
};

/** Line of `widget.js` on which the plugin's own code starts. */
export const CODE_LINE = moduleText("x", "@@").split("\n").indexOf("@@") + 1;

/** `compiled` saves compiling again when the caller has the result. */
export const buildWorkshopPack = (
  draft: WorkshopDraft,
  existing?: Fields,
  compiled: CompileResult = compileJsx(draft.source),
): Fields => {
  if (!compiled.ok) throw new Error(compiled.message);
  const page = pageTitle(draft.slug);
  const prefix = assetPrefix(draft.slug);
  const styles = stylePrefix(draft.slug);
  const assets = draft.assets.map(({ name, type, text }): [string, Fields] => [prefix + name, { type, text }]);
  const sheets = draft.assets
    .filter(({ type }) => type === "text/css")
    .map(({ name, type, text }): [string, Fields] => [
      styles + name,
      { type, text: scopeCss(draft.slug, text), tags: "$:/tags/Stylesheet" },
    ]);
  // Only what the workshop writes is removed: an agent may have added tiddlers of its own.
  const old = Object.keys(innerTiddlers(existing));
  const oldAssets = old.filter((title) => title.startsWith(prefix) || title.startsWith(styles));
  const hasReadme = old.includes(`${packTitle(draft.slug)}/readme`);
  const name = draft.name.trim() || draft.slug;
  const pack = buildPack(existing, {
    slug: draft.slug,
    name,
    description: draft.description,
    remove: ["nav", ...oldAssets],
    tiddlers: {
      "source.jsx": { type: "text/jsx", text: draft.source },
      "widget.js": {
        type: "application/javascript",
        "module-type": "widget",
        text: moduleText(draft.slug, compiled.code),
      },
      page: { caption: name, text: `<$${widgetName(draft.slug)}/>` },
      ...(draft.sidebar && {
        nav: {
          tags: "$:/tags/tiddly/anchor/sidebar-nav",
          text: `<$link to="${page}" class="tiddly-nav-item"><$view tiddler="${page}" field="caption"/></$link>`,
        },
      }),
      ...(!hasReadme && { readme: { type: "text/vnd.tiddlywiki", text: README } }),
      ...Object.fromEntries([...assets, ...sheets]),
    },
  });
  return { ...pack, list: pack.list ?? "readme" };
};

/** The draft a pack was built from, or null when it was not made in the workshop. */
export const readWorkshopPack = (fields: Fields): WorkshopDraft | null => {
  const tiddlers = innerTiddlers(fields);
  const source = tiddlers[`${fields.title}/source.jsx`]?.text;
  if (source === undefined) return null;
  // A pack made by hand can have a title that the workshop cannot write. It opens as a copy.
  const slug = slugify(fields.title.split("/").pop() ?? "");
  const prefix = `${fields.title}/assets/`;
  return {
    slug,
    name: fields.name ?? "",
    description: fields.description ?? "",
    source,
    sidebar: `${fields.title}/nav` in tiddlers,
    assets: Object.entries(tiddlers)
      .filter(([title]) => title.startsWith(prefix))
      .map(([title, { type, text }]) => ({ name: title.slice(prefix.length), type, text })),
  };
};
