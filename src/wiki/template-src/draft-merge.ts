import { diffLines } from "../plugins/tiddly-history/diff";

type Fields = Record<string, unknown>;
interface Tiddler {
  fields: Fields;
}
interface Tw {
  Tiddler: new (...parts: unknown[]) => Tiddler;
  wiki: { getTiddler(title: string): Tiddler | undefined; findDraft(title: string): string | undefined };
  hooks: {
    addHook(name: "th-editing-tiddler", callback: (event: { param?: string; tiddlerTitle?: string }) => unknown): void;
    addHook(name: "th-saving-tiddler", callback: (saving: Tiddler, draft: Tiddler) => Tiddler): void;
  };
}

/** Lines `start` to `end` of the old text, and what they became. */
interface Hunk {
  start: number;
  end: number;
  lines: string[];
}

const hunksOf = (before: string, after: string): Hunk[] => {
  const [old, next] = [before.split("\n"), after.split("\n")];
  const shortest = Math.min(old.length, next.length);
  // A long file with a small change stays below the size limit of `diffLines`.
  let head = 0;
  while (head < shortest && old[head] === next[head]) head++;
  let tail = 0;
  while (tail < shortest - head && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  const middle = (lines: string[]) => lines.slice(head, lines.length - tail);
  const [removed, added] = [middle(old), middle(next)];
  if (!removed.length || !added.length) {
    return removed.length || added.length ? [{ start: head, end: head + removed.length, lines: added }] : [];
  }
  const hunks: Hunk[] = [];
  let at = head;
  let open: Hunk | undefined;
  for (const { op, text } of diffLines(removed.join("\n"), added.join("\n"))) {
    if (op === "equal") {
      open = undefined;
      at++;
      continue;
    }
    if (!open) hunks.push((open = { start: at, end: at, lines: [] }));
    if (op === "insert") open.lines.push(text);
    else open.end = ++at;
  }
  return hunks;
};

/** `draft` with the changes from `before` to `now`. Where both changed the same lines, the draft's
 * stay. A line that both added is there once. */
const mergeText = (before: string, draft: string, now: string): string => {
  const typed = hunksOf(before, draft);
  const same = (a: Hunk, b: Hunk) =>
    a.start === b.start && a.end === b.end && a.lines.join("\n") === b.lines.join("\n");
  const others = hunksOf(before, now).filter(
    (other) => !typed.some((mine) => (other.start < mine.end && mine.start < other.end) || same(other, mine)),
  );
  const lines = before.split("\n");
  const merged: string[] = [];
  let at = 0;
  for (const hunk of [...others, ...typed].sort((a, b) => a.start - b.start || a.end - b.end)) {
    merged.push(...lines.slice(at, hunk.start), ...hunk.lines);
    at = hunk.end;
  }
  return [...merged, ...lines.slice(at)].join("\n");
};

/** Not the user's to change in a draft, or set by confirming it. */
const OWN_FIELDS = ["title", "draft.of", "draft.title", "created", "creator", "modified", "modifier"];

/**
 * A draft is a copy of the note from when the edit began. Confirming it must not undo what changed
 * in the note since, such as a task state set from the Agenda. So what the user left as it was
 * in the draft takes the value that the note has now.
 */
export const installDraftMerge = ($tw: Tw): void => {
  const starts = new Map<string, Tiddler | undefined>();
  $tw.hooks.addHook("th-editing-tiddler", (event) => {
    const title = event.param || event.tiddlerTitle || "";
    if (!$tw.wiki.findDraft(title)) starts.set(title, $tw.wiki.getTiddler(title));
    return event;
  });
  $tw.hooks.addHook("th-saving-tiddler", (saving, draft) => {
    const title = String(draft.fields["draft.of"]);
    const before = starts.get(title)?.fields;
    const now = $tw.wiki.getTiddler(title)?.fields;
    starts.delete(title);
    if (!before || !now) return saving;
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const patch: Fields = {};
    for (const name of new Set([...Object.keys(before), ...Object.keys(now)])) {
      if (!OWN_FIELDS.includes(name) && same(draft.fields[name], before[name])) patch[name] = now[name];
    }
    // An Org note's text is its whole file, so it holds the task fields too.
    if (now.type === "text/x-org" && !("text" in patch)) {
      const [old, typed, current] = [before, draft.fields, now].map((fields) => String(fields.text ?? ""));
      patch.text = mergeText(old, typed, current);
    }
    return new $tw.Tiddler(saving, patch);
  });
};
