/** Turns a workshop draft into a user plugin pack, and back. */
import { buildPack } from "../../template-src/plugin-write";
import type { Asset } from "./assets";
import { compileJsx, IMPORTS } from "./compile";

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
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "plugin";

/** The user prefix keeps a plugin named "List" from replacing the core `<$list>` widget. */
export const widgetName = (slug: string) => `user-${slug}`;

export const pageTitle = (slug: string) => `$:/plugins/user/${slug}/page`;

const assetPrefix = (slug: string) => `$:/plugins/user/${slug}/assets/`;

const innerTiddlers = (fields: Fields | undefined): Record<string, Fields> => {
  try {
    return (JSON.parse(fields?.text ?? "") as { tiddlers?: Record<string, Fields> }).tiddlers ?? {};
  } catch {
    return {};
  }
};

const moduleText = (slug: string, code: string) => {
  const imports = Object.entries(IMPORTS).map(([name, expression]) => `${JSON.stringify(name)}: ${expression}`);
  return `// Compiled from source.jsx by the Tiddly workshop.
var kit = require("$:/plugins/tiddly-ui/kit.js");
var plugin = {};
(function (exports, require) {
${code}
})(plugin, function (name) {
  return { ${imports.join(", ")} }[name];
});
exports[${JSON.stringify(widgetName(slug))}] = kit.widget(require("$:/core/modules/widgets/widget.js").widget, plugin.default, ${JSON.stringify(assetPrefix(slug))});
`;
};

export const buildWorkshopPack = (draft: WorkshopDraft, existing?: Fields): Fields => {
  const compiled = compileJsx(draft.source);
  if (!compiled.ok) throw new Error(compiled.message);
  const page = pageTitle(draft.slug);
  const prefix = assetPrefix(draft.slug);
  const assets = draft.assets.map(({ name, type, text }): [string, Fields] => [
    prefix + name,
    { type, text, ...(type === "text/css" && { tags: "$:/tags/Stylesheet" }) },
  ]);
  // Only what the workshop writes is removed: an agent may have added tiddlers of its own.
  const oldAssets = Object.keys(innerTiddlers(existing)).filter((title) => title.startsWith(prefix));
  return buildPack(existing, {
    slug: draft.slug,
    name: draft.name,
    description: draft.description,
    remove: ["nav", ...oldAssets],
    tiddlers: {
      "source.jsx": { type: "text/jsx", text: draft.source },
      "widget.js": {
        type: "application/javascript",
        "module-type": "widget",
        text: moduleText(draft.slug, compiled.code),
      },
      page: { caption: draft.name, text: `<$${widgetName(draft.slug)}/>` },
      ...(draft.sidebar && {
        nav: {
          tags: "$:/tags/tiddly/anchor/sidebar-nav",
          text: `<$link to="${page}" class="tiddly-nav-item"><$view tiddler="${page}" field="caption"/></$link>`,
        },
      }),
      ...Object.fromEntries(assets),
    },
  });
};

/** The draft a pack was built from, or null when it was not made in the workshop. */
export const readWorkshopPack = (fields: Fields): WorkshopDraft | null => {
  const tiddlers = innerTiddlers(fields);
  const source = tiddlers[`${fields.title}/source.jsx`]?.text;
  if (source === undefined) return null;
  const slug = fields.title.split("/").pop() ?? "";
  const prefix = assetPrefix(slug);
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
