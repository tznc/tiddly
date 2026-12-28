// @vitest-environment node
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NOTICE_EVENT, type Notice } from "../plugins/lib/notice";
import { installOrgTitle } from "./org-title";

type Fields = Record<string, unknown>;
interface Tw {
  boot: { argv: string[]; boot(done: () => void): void };
  rootWidget: { dispatchEvent(event: object): void };
  fakeDocument: Document;
  wiki: {
    addTiddler(tiddler: object): void;
    deleteTiddler(title: string): void;
    getTiddler(title: string): { fields: Fields } | undefined;
    relinkTiddler(from: string, to: string, options: object): void;
    parseText(type: string, text: string): unknown;
    makeWidget(parser: unknown, options: object): { render(parent: unknown, next: null): void; children: Navigator[] };
  };
}
interface Navigator {
  children: Navigator[];
  dispatchEvent(event: object): void;
}

const org = (title: string, body = "* Heading\n") => `#+title: ${title}\n${body}`;
const DRAFT = "Draft of 'Old'";

/** Saving the Org source of a note whose `#+TITLE` was typed over. */
describe("#+TITLE at save", () => {
  let tw: Tw;
  let send: () => void;
  let notices: string[];

  beforeEach(async () => {
    tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki() as Tw;
    tw.boot.argv = ["--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    tw.rootWidget = { dispatchEvent: () => {} };
    notices = [];
    const shell = new EventTarget();
    shell.addEventListener(NOTICE_EVENT, (event) => notices.push((event as CustomEvent<Notice>).detail.text));
    vi.stubGlobal("window", shell);
    installOrgTitle(tw as unknown as Parameters<typeof installOrgTitle>[0]);
    const tree = tw.wiki.makeWidget(
      tw.wiki.parseText("text/vnd.tiddlywiki", "<$navigator story='S'><$button/></$navigator>"),
      { document: tw.fakeDocument },
    );
    tree.render(tw.fakeDocument.createElement("div"), null);
    const find = (node: Navigator): Navigator => (node.children.length ? find(node.children[0]) : node);
    const inside = find(tree.children[0]);
    send = () => inside.dispatchEvent({ type: "tm-save-tiddler", tiddlerTitle: DRAFT, event: { view: {} } });
  });
  afterEach(() => vi.unstubAllGlobals());

  const save = (text: string, { saved = org("Old"), field = "Old" } = {}) => {
    tw.wiki.addTiddler({ title: "Old", type: "text/x-org", text: saved });
    tw.wiki.addTiddler({ title: DRAFT, type: "text/x-org", text, "draft.of": "Old", "draft.title": field });
    send();
  };
  const text = (title: string) => tw.wiki.getTiddler(title)?.fields.text;

  it("renames the note and relinks it", () => {
    const relink = vi.spyOn(tw.wiki, "relinkTiddler");
    save(org("New name"));
    expect(text("New name")).toBe(org("New name"));
    expect(tw.wiki.getTiddler("Old")).toBeUndefined();
    expect(relink).toHaveBeenCalledWith("Old", "New name", { dontRenameInTags: true, dontRenameInLists: true });
  });

  it("lets a changed title field win", () => {
    save(org("From the text"), { field: "From the field" });
    expect(text("From the field")).toBe(org("From the text"));
    expect(tw.wiki.getTiddler("From the text")).toBeUndefined();
  });

  it("never overwrites another note", () => {
    tw.wiki.addTiddler({ title: "Taken", text: "mine" });
    save(org("Taken", "body\n"));
    expect(text("Taken")).toBe("mine");
    expect(text("Old")).toBe(org("Old", "body\n"));
    expect(notices).toEqual(["“Taken” already exists, so this note keeps the title “Old”."]);
  });

  it.each([
    ["#+title:\r\nbody\r\n", "#+title: Old\r\nbody\r\n", "#+TITLE is empty"],
    ["#+TITLE: $:/SiteTitle\n", "#+TITLE: Old\n", "A title cannot start with $:/"],
  ])("keeps the title, and says why, for %j", (typed, kept, why) => {
    save(typed);
    expect(text("Old")).toBe(kept);
    expect(notices).toEqual([`${why}, so this note keeps the title “Old”.`]);
  });

  it.each([
    "#+begin_src org\n#+title: In a block\n#+end_src\n#+title: Old\n",
    ":NOTES:\n#+title: In a drawer\n:END:\n#+title: Old\n",
    "#+title: Old\n#+title: Second\n",
    "body\n* Heading\n#+title: Below a heading\n",
  ])("leaves the title alone for %j", (typed) => {
    save(typed);
    expect(text("Old")).toBe(typed);
    expect(notices).toEqual([]);
  });

  it("leaves alone a #+TITLE that differed before this edit", () => {
    save(org("Elsewhere", "more\n"), { saved: org("Elsewhere") });
    expect(text("Old")).toBe(org("Elsewhere", "more\n"));
    expect(tw.wiki.getTiddler("Elsewhere")).toBeUndefined();
  });
});
