/**
 * Iframe side of the agent's plugin tools. The app sends a tool call to the shell
 * (`plugin-tool-request`), the shell posts it here as `tiddly:plugin-tool`, and the
 * answer goes back as `tiddly:plugin-tool-result`. Answers come from the booted wiki,
 * which knows the built-in plugin packs as well as the ones in the wiki folder.
 */

import { validatePack } from "./plugin-validate";
import { buildPack, packTitle, type WriteArgs } from "./plugin-write";

type Fields = Record<string, string>;

/** The parts of `$tw.wiki` the tools read. */
export interface ToolWiki {
  allTitles: () => string[];
  getFields: (title: string) => Fields | undefined;
  getPluginInfo: (title: string) => { tiddlers: Record<string, Fields> } | undefined;
  /** Names of every widget the booted wiki knows (`<$name>`). */
  widgetNames: () => string[];
  /** Saves a tiddler to the wiki folder and syncs it into the wiki. */
  writeTiddler: (fields: Fields) => Promise<void>;
  /** Saved versions of a tiddler, newest first (`history.rs`). */
  listVersions: (title: string) => Promise<VersionSummary[]>;
  /** Restores a saved version as a new save, then syncs it into the wiki. */
  restoreVersion: (title: string, versionId: number) => Promise<void>;
}

export interface VersionSummary {
  id: number;
  changeType: string;
  snapshotAt: string;
  revision?: string | null;
}

/** What the shell knows and the iframe does not. */
export interface ToolContext {
  /** Packs whose current content the user has not approved. */
  pending: string[];
}

export interface PluginSummary {
  title: string;
  name: string;
  description: string | null;
  version: string | null;
  status: "enabled" | "disabled" | "pending-review";
  hasJavaScript: boolean;
  tiddlerCount: number;
}

const DISABLED_PREFIX = "$:/config/Plugins/Disabled/";
const TEXT_LIMIT = 20000;

const isModule = (fields: Fields) =>
  typeof fields["module-type"] === "string" || fields.type === "application/javascript";

const innerTiddlers = (wiki: ToolWiki, title: string): Record<string, Fields> => {
  const registered = wiki.getPluginInfo(title);
  if (registered) return registered.tiddlers;
  try {
    const parsed = JSON.parse(wiki.getFields(title)?.text ?? "") as { tiddlers?: Record<string, Fields> };
    return parsed.tiddlers ?? {};
  } catch {
    return {};
  }
};

const isPlugin = (fields: Fields | undefined): fields is Fields =>
  !!fields && fields.type === "application/json" && typeof fields["plugin-type"] === "string";

export const listPlugins = (wiki: ToolWiki, context: ToolContext, args: { query?: string | null }): PluginSummary[] => {
  const query = (args.query ?? "").trim().toLowerCase();
  const pending = new Set(context.pending);
  return wiki
    .allTitles()
    .filter((title) => isPlugin(wiki.getFields(title)) && wiki.getFields(title)?.["plugin-type"] === "plugin")
    .sort()
    .map((title): PluginSummary => {
      const fields = wiki.getFields(title) as Fields;
      const inner = Object.values(innerTiddlers(wiki, title));
      const disabled = wiki.getFields(`${DISABLED_PREFIX}${title}`)?.text?.trim() === "yes";
      return {
        title,
        name: fields.name || title,
        description: fields.description || null,
        version: fields.version || null,
        status: pending.has(title) ? "pending-review" : disabled ? "disabled" : "enabled",
        hasJavaScript: inner.some(isModule),
        tiddlerCount: inner.length,
      };
    })
    .filter(
      (plugin) =>
        !query ||
        [plugin.title, plugin.name, plugin.description ?? ""].some((text) => text.toLowerCase().includes(query)),
    );
};

export const readPlugin = (
  wiki: ToolWiki,
  args: { plugin: string; titles?: string[] | null; type?: string | null },
): { plugin: Fields; tiddlers: Fields[] } => {
  const fields = wiki.getFields(args.plugin);
  if (!isPlugin(fields)) throw new Error(`Not a plugin: ${args.plugin}`);
  const wanted = args.titles?.length ? new Set(args.titles) : null;
  const tiddlers = Object.entries(innerTiddlers(wiki, args.plugin))
    .filter(([title, inner]) => (!wanted || wanted.has(title)) && (!args.type || inner.type === args.type))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([title, inner]) => {
      const text = inner.text ?? "";
      const cut = !wanted && text.length > TEXT_LIMIT;
      return {
        title,
        ...inner,
        ...(inner.text === undefined
          ? {}
          : {
              text: cut
                ? `${text.slice(0, TEXT_LIMIT)}\n… [cut at ${TEXT_LIMIT} of ${text.length} characters; ask for this title to read it all]`
                : text,
            }),
      };
    });
  const { text: _body, ...plugin } = fields;
  return { plugin, tiddlers };
};

type TwLike = {
  syncer?: { syncFromServer?: () => void };
  modules?: { types?: Record<string, Record<string, { exports?: Record<string, unknown> }>> };
  wiki: {
    allTitles: () => string[];
    getTiddler: (title: string) => { fields: Record<string, unknown> } | undefined;
    getPluginInfo: (title: string) => { tiddlers: Record<string, Fields> } | undefined;
  };
};

const stringFields = (fields: Record<string, unknown>): Fields =>
  Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.map((item) => (/\s/.test(item) ? `[[${item}]]` : item)).join(" ") : String(value),
    ]),
  );

/** The parts of the Tiddly bridge the tools use. */
export interface ToolBridge {
  tw_put_tiddler: (title: string, fields: Fields) => Promise<unknown>;
  history_list_versions: (title: string) => Promise<VersionSummary[]>;
  history_restore_version: (title: string, versionId: number) => Promise<unknown>;
}

const findBridge = (win: Window): ToolBridge | null => {
  const holder = win as unknown as { __TW_TAURI_BRIDGE__?: ToolBridge };
  return holder.__TW_TAURI_BRIDGE__ ?? (win.parent as unknown as typeof holder).__TW_TAURI_BRIDGE__ ?? null;
};

const needBridge = (bridge: ToolBridge | null) => {
  if (!bridge) throw new Error("The Tiddly bridge is unavailable.");
  return bridge;
};

export const toolWiki = (tw: TwLike, bridge: ToolBridge | null = null): ToolWiki => ({
  allTitles: () => tw.wiki.allTitles(),
  getFields: (title) => {
    const tiddler = tw.wiki.getTiddler(title);
    return tiddler ? stringFields(tiddler.fields) : undefined;
  },
  getPluginInfo: (title) => tw.wiki.getPluginInfo(title),
  widgetNames: () =>
    Object.values(tw.modules?.types?.widget ?? {}).flatMap((module) => Object.keys(module.exports ?? {})),
  writeTiddler: async (fields) => {
    await needBridge(bridge).tw_put_tiddler(fields.title, fields);
    tw.syncer?.syncFromServer?.();
  },
  listVersions: (title) => needBridge(bridge).history_list_versions(title),
  restoreVersion: async (title, versionId) => {
    await needBridge(bridge).history_restore_version(title, versionId);
    tw.syncer?.syncFromServer?.();
  },
});

const writePlugin = async (wiki: ToolWiki, args: WriteArgs) => {
  const title = packTitle(args.slug);
  const fields = buildPack(wiki.getFields(title), args);
  await wiki.writeTiddler(fields);
  return {
    title,
    version: fields.version,
    status: "pending-review",
    validation: validatePack(fields, wiki.widgetNames()),
    next: "Fix any validation errors, then ask the user to review and approve the plugin in Settings.",
  };
};

export const runPluginTool = async (
  wiki: ToolWiki,
  context: ToolContext,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> => {
  switch (name) {
    case "plugin_write":
      return writePlugin(wiki, args as unknown as WriteArgs);
    case "plugin_list":
      return listPlugins(wiki, context, args as { query?: string });
    case "plugin_read":
      return readPlugin(wiki, args as { plugin: string; titles?: string[]; type?: string });
    case "plugin_export": {
      const title = String(args.plugin ?? "");
      const fields = wiki.getFields(title);
      if (!isPlugin(fields)) throw new Error(`Not a plugin: ${title}`);
      const { bag: _bag, revision: _revision, ...shared } = fields;
      return { fileName: `${title.split("/").pop()}.json`, json: JSON.stringify([shared], null, 2) };
    }
    case "plugin_history": {
      const title = String(args.plugin ?? "");
      if (!title.startsWith("$:/plugins/user/"))
        throw new Error("History is kept for user plugins ($:/plugins/user/...).");
      return wiki.listVersions(title);
    }
    case "plugin_revert": {
      const title = String(args.plugin ?? "");
      if (!title.startsWith("$:/plugins/user/"))
        throw new Error("Only user plugins ($:/plugins/user/...) can be reverted.");
      await wiki.restoreVersion(title, Number(args.versionId));
      return {
        title,
        status: "pending-review",
        next: "The restored version needs the user's approval again before it runs.",
      };
    }
    case "plugin_validate": {
      const title = String(args.plugin ?? "");
      const fields = wiki.getFields(title);
      if (!fields) throw new Error(`No such plugin: ${title}`);
      return validatePack(fields, wiki.widgetNames());
    }
    default:
      throw new Error(`Unknown plugin tool: ${name}`);
  }
};

/** Answers `tiddly:plugin-tool` messages from the shell (the parent window only). */
export const installPluginTools = (win: Window, tw: TwLike) => {
  win.addEventListener("message", async (event: MessageEvent) => {
    const data = event.data;
    if (data?.type !== "tiddly:plugin-tool" || event.source !== win.parent) return;
    const reply = (body: { result?: unknown; error?: string }) =>
      win.parent.postMessage({ type: "tiddly:plugin-tool-result", id: data.id, ...body }, "*");
    try {
      const wiki = toolWiki(tw, findBridge(win));
      reply({ result: await runPluginTool(wiki, data.context ?? { pending: [] }, data.name, data.arguments ?? {}) });
    } catch (error) {
      reply({ error: error instanceof Error ? error.message : String(error) });
    }
  });
};
