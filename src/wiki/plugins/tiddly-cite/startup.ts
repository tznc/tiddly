/**
 * Keeps `@key` reference tiddlers in step with the library: after a note that cites a key is
 * saved, when the sources may have changed (`LIBRARY_STATE`, also set here when the window
 * regains focus) and when the citation style changes. Syncing needs the Tauri bridge, so a
 * published wiki never syncs.
 * Built to `$:/plugins/tiddly-cite/startup.js` (module-type: startup).
 */
import { onShellMessage } from "../lib/messages";
import { citeBridge } from "./bridge";
import { LIBRARY_STATE, STYLE_CONFIG } from "./config";
import { citedKeys, REFERENCE_TAG, type ReferenceWiki, stripPrivateFields, syncReferences } from "./references";

interface TwTiddler {
  getFieldStrings(): Record<string, string>;
}

declare const $tw: {
  browser: boolean;
  wiki: {
    getTiddler(title: string): TwTiddler | undefined;
    getTiddlerText(title: string, fallback?: string): string | null;
    addTiddler(tiddler: unknown): void;
    filterTiddlers(filter: string): string[];
    addEventListener(type: "change", listener: (changes: Record<string, { deleted?: boolean }>) => void): void;
  };
  Tiddler: new (...fields: Record<string, unknown>[]) => unknown;
};
declare const exports: Record<string, unknown>;

const SYNC_DELAY_MS = 800;

exports.name = "tiddly-cite-references";
exports.platforms = ["browser"];
exports.after = ["startup"];
exports.synchronous = true;

exports.startup = () => {
  const { wiki } = $tw;
  const referenceWiki: ReferenceWiki = {
    getFields: (title) => wiki.getTiddler(title)?.getFieldStrings(),
    putFields: (fields) => wiki.addTiddler(new $tw.Tiddler(fields)),
  };
  const sync = (keys: string[]) => {
    // Looked up per sync: the bridge can arrive after boot (see the syncadaptor).
    const api = citeBridge();
    if (!api?.cite_render || !api.cite_references) return;
    const style = (wiki.getTiddlerText(STYLE_CONFIG, "") ?? "").trim();
    syncReferences(keys, {
      wiki: referenceWiki,
      library: (keys) => api.cite_references!(keys).then((found) => found.items),
      render: (groups) => api.cite_render!(groups, style || undefined),
      style,
    }).catch((error: unknown) => console.warn("tiddly-cite: reference sync failed", error));
  };
  const refreshAll = () => sync(wiki.filterTiddlers(`[tag[${REFERENCE_TAG}]get[cite-key]]`));

  const changed = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  wiki.addEventListener("change", (changes) => {
    if (changes[STYLE_CONFIG] || changes[LIBRARY_STATE]) refreshAll();
    // Here, not on a timer: the syncer loads notes after boot, and older copies can hold private fields.
    stripPrivateFields(Object.keys(changes), referenceWiki);
    for (const [title, change] of Object.entries(changes)) {
      if (!change.deleted && !title.startsWith("$:/") && !title.startsWith("@")) changed.add(title);
    }
    if (changed.size === 0) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const keys = [...changed].flatMap((title) => citedKeys(wiki.getTiddlerText(title, "") ?? ""));
      changed.clear();
      sync([...new Set(keys)]);
    }, SYNC_DELAY_MS);
  });
  onShellMessage(({ type }) => {
    // A library file or Zotero may have changed while the window was away.
    if (type === "tiddly:window-focused")
      wiki.addTiddler(new $tw.Tiddler({ title: LIBRARY_STATE, text: String(Date.now()) }));
  });
  setTimeout(refreshAll, SYNC_DELAY_MS);
};
