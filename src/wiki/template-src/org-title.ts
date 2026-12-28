import { showNotice } from "../plugins/lib/notice";

type Fields = Record<string, unknown>;
type Tiddler = { fields: Fields };
type NavigatorEvent = { param?: string; tiddlerTitle?: string };
type Handler = (this: unknown, event: NavigatorEvent) => unknown;

interface Tw {
  modules: {
    execute(title: "$:/core/modules/widgets/navigator.js"): {
      navigator: { prototype: { handleSaveTiddlerEvent: Handler } };
    };
  };
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): Tiddler | undefined;
    addTiddler(tiddler: unknown): void;
    tiddlerExists(title: string): boolean;
    isShadowTiddler(title: string): boolean;
    relinkTiddler(from: string, to: string, options: Record<string, boolean>): void;
  };
}

/**
 * The line that names an .org file, as the store reads it: the first `#+TITLE` above the first
 * heading, outside blocks and drawers.
 */
const titleLine = (lines: string[]): number => {
  const heading = lines.findIndex((line) => /^\*+([ \t]|\r?$)/.test(line));
  const head = lines.slice(0, heading < 0 ? lines.length : heading).map((line) => line.trim().toLowerCase());
  for (let at = 0; at < head.length; at++) {
    if (head[at].startsWith("#+title:")) return at;
    const block = /^#\+begin_(\S+)/.exec(head[at])?.[1];
    const drawer = /^:(?!end:)[\w-]+:$/.test(head[at]);
    const end = block ? `#+end_${block}` : drawer ? ":end:" : "";
    const closed = end ? head.indexOf(end, at + 1) : -1;
    if (closed > 0) at = closed;
  }
  return -1;
};

const fileTitle = (text: unknown): string | undefined => {
  const lines = String(text ?? "").split("\n");
  const line = lines[titleLine(lines)];
  return line?.slice(line.indexOf(":") + 1).trim();
};

const withFileTitle = (text: string, title: string): string => {
  const lines = text.split("\n");
  const at = titleLine(lines);
  const line = lines[at];
  lines[at] = `${line.slice(0, line.indexOf(":") + 1)} ${title}${line.endsWith("\r") ? "\r" : ""}`;
  return lines.join("\n");
};

/**
 * A `#+TITLE` typed into the Org source renames the note as it is saved, unless the title field
 * was changed too. The store reads the line at the next start, so one that cannot be the title
 * is put back.
 */
export const installOrgTitle = ($tw: Tw): void => {
  const { wiki } = $tw;
  const { prototype } = $tw.modules.execute("$:/core/modules/widgets/navigator.js").navigator;
  const save = prototype.handleSaveTiddlerEvent;
  prototype.handleSaveTiddlerEvent = function (event) {
    const draft = wiki.getTiddler(event.param || event.tiddlerTitle || "");
    const old = String(draft?.fields["draft.of"] ?? "");
    const typed = fileTitle(draft?.fields.text);
    if (
      !old ||
      draft?.fields.type !== "text/x-org" ||
      String(draft.fields["draft.title"] ?? "").trim() !== old ||
      typed === undefined ||
      typed === old ||
      typed === fileTitle(wiki.getTiddler(old)?.fields.text)
    ) {
      return save.call(this, event);
    }

    const why = !typed
      ? "#+TITLE is empty"
      : typed.startsWith("$:/")
        ? "A title cannot start with $:/"
        : wiki.tiddlerExists(typed) || wiki.isShadowTiddler(typed)
          ? `“${typed}” already exists`
          : "";
    if (why) {
      wiki.addTiddler(new $tw.Tiddler(draft, { text: withFileTitle(String(draft.fields.text), old) }));
      showNotice({ text: `${why}, so this note keeps the title “${old}”.` });
      return save.call(this, event);
    }

    const existed = wiki.tiddlerExists(old);
    wiki.addTiddler(new $tw.Tiddler(draft, { "draft.title": typed }));
    const result = save.call(this, event);
    // As a rename in the note's title does: links follow, tags and lists stay.
    if (existed && !wiki.tiddlerExists(old)) {
      wiki.relinkTiddler(old, typed, { dontRenameInTags: true, dontRenameInLists: true });
    }
    return result;
  };
};
