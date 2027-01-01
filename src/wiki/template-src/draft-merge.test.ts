// @vitest-environment node
import { createRequire } from "node:module";
import { beforeEach, describe, expect, it } from "vitest";
import { installDraftMerge } from "./draft-merge";

type Fields = Record<string, unknown>;
interface Tw {
  boot: { argv: string[]; boot(done: () => void): void };
  Tiddler: new (...parts: unknown[]) => { fields: Fields };
  rootWidget: { dispatchEvent(event: object): void };
  fakeDocument: Document;
  wiki: {
    addTiddler(tiddler: unknown): void;
    getTiddler(title: string): { fields: Fields } | undefined;
    findDraft(title: string): string | undefined;
    parseText(type: string, text: string): unknown;
    makeWidget(parser: unknown, options: object): { render(parent: unknown, next: null): void; children: Navigator[] };
  };
}
interface Navigator {
  children: Navigator[];
  dispatchEvent(event: object): void;
}

const file = (state: string, body = "* Balcony\nfirst\n") =>
  `:PROPERTIES:\n:TODO: ${state}\n:END:\n#+TITLE: Plan\n\n${body}`;

let tw: Tw;
let send: (type: string, tiddlerTitle: string) => void;

beforeEach(async () => {
  tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  tw.rootWidget = { dispatchEvent: () => {} };
  installDraftMerge(tw as unknown as Parameters<typeof installDraftMerge>[0]);
  const tree = tw.wiki.makeWidget(
    tw.wiki.parseText("text/vnd.tiddlywiki", "<$navigator story='S'><$button/></$navigator>"),
    {
      document: tw.fakeDocument,
    },
  );
  tree.render(tw.fakeDocument.createElement("div"), null);
  const find = (node: Navigator): Navigator => (node.children.length ? find(node.children[0]) : node);
  const inside = find(tree.children[0]);
  send = (type, tiddlerTitle) => inside.dispatchEvent({ type, tiddlerTitle, event: { view: {} } });
  tw.wiki.addTiddler({ title: "Plan", type: "text/x-org", todo: "TODO", tags: "home", text: file("TODO") });
});

const note = () => tw.wiki.getTiddler("Plan")!.fields;
const change = (title: string, fields: Fields) => tw.wiki.addTiddler(new tw.Tiddler(tw.wiki.getTiddler(title), fields));
const type = (fields: Fields) => change(tw.wiki.findDraft("Plan")!, fields);

describe("confirming an edit of a note that changed meanwhile", () => {
  it("keeps a task state set from the Agenda, and what the user typed", () => {
    send("tm-edit-tiddler", "Plan");
    change("Plan", { todo: "DONE", closed: "2026-12-27", text: file("DONE\n:CLOSED: [2026-12-27]") });
    type({ text: file("TODO", "* Balcony\nfirst\nsecond\n") });
    send("tm-save-tiddler", tw.wiki.findDraft("Plan")!);
    expect(note()).toMatchObject({
      todo: "DONE",
      closed: "2026-12-27",
      text: file("DONE\n:CLOSED: [2026-12-27]", "* Balcony\nfirst\nsecond\n"),
    });
    expect(note()["draft.of"]).toBeUndefined();
  });

  it("removes a field that was removed, and keeps the fields changed in the draft", () => {
    send("tm-edit-tiddler", "Plan");
    change("Plan", { todo: undefined, priority: "A" });
    type({ tags: "home garden", priority: "B" });
    send("tm-save-tiddler", tw.wiki.findDraft("Plan")!);
    expect(note()).toMatchObject({ tags: ["home", "garden"], priority: "B" });
    expect(note()).not.toHaveProperty("todo");
  });

  it("keeps lines that both added at the same place", () => {
    send("tm-edit-tiddler", "Plan");
    change("Plan", { text: file("TODO\n:CLOSED: [2026-12-27]") });
    type({ text: file("TODO\n:OWNER: me") });
    send("tm-save-tiddler", tw.wiki.findDraft("Plan")!);
    expect(note().text).toBe(file("TODO\n:CLOSED: [2026-12-27]\n:OWNER: me"));
  });

  it("keeps a line once when both added the same one, in a long file too", () => {
    for (const length of [3, 2_000]) {
      const lines = Array.from({ length }, (_, i) => `line ${i}`);
      const added = (mine: string) => ["new", ...lines.slice(0, 2), "same", ...lines.slice(2), mine].join("\n");
      change("Plan", { text: lines.join("\n") });
      send("tm-edit-tiddler", "Plan");
      change("Plan", { text: added("theirs") });
      type({ text: added("mine") });
      send("tm-save-tiddler", tw.wiki.findDraft("Plan")!);
      expect(note().text).toBe(`${added("theirs")}\nmine`);
    }
  });

  it("keeps the line of the draft when both changed it", () => {
    send("tm-edit-tiddler", "Plan");
    change("Plan", { text: file("NEXT") });
    type({ text: file("WAITING") });
    send("tm-save-tiddler", tw.wiki.findDraft("Plan")!);
    expect(note().text).toBe(file("WAITING"));
  });

  it("merges a long file with CRLF line ends", () => {
    const body = "* Balcony\nline\n".repeat(3000);
    const crlf = (text: string) => text.replaceAll("\n", "\r\n");
    change("Plan", { text: crlf(file("TODO", body)) });
    send("tm-edit-tiddler", "Plan");
    change("Plan", { text: crlf(file("DONE", body)) });
    type({ text: crlf(file("TODO", `${body}typed\n`)) });
    send("tm-save-tiddler", tw.wiki.findDraft("Plan")!);
    expect(note().text).toBe(crlf(file("DONE", `${body}typed\n`)));
  });

  it("starts from the note as it is at the next edit", () => {
    send("tm-edit-tiddler", "Plan");
    send("tm-save-tiddler", tw.wiki.findDraft("Plan")!);
    change("Plan", { todo: "DONE" });
    send("tm-edit-tiddler", "Plan");
    type({ todo: "TODO" });
    send("tm-save-tiddler", tw.wiki.findDraft("Plan")!);
    expect(note().todo).toBe("TODO");
  });
});
