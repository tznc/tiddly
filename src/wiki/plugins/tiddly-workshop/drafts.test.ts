import { describe, expect, it } from "vitest";
import {
  type Draft,
  DRAFT_PREFIX,
  draftFields,
  draftStatus,
  listDamaged,
  listDrafts,
  newDraft,
  otherVersion,
  packMark,
  packTitleOf,
  STARTER_SOURCE,
} from "./drafts";
import { compileJsx } from "./compile";
import { buildWorkshopPack } from "./pack";

const wikiOf = (...tiddlers: Record<string, string>[]) => {
  const byTitle = new Map(tiddlers.map((fields) => [fields.title, { fields }]));
  return { allTitles: () => [...byTitle.keys()], getTiddler: (title: string) => byTitle.get(title) };
};
const draft: Draft = {
  ...newDraft(wikiOf(), "Reading list"),
  assets: [{ name: "a.png", type: "image/png", text: "" }],
};

describe("workshop drafts", () => {
  it("starts from code that compiles, with sample notes to show", () => {
    expect(compileJsx(STARTER_SOURCE).ok).toBe(true);
    expect(draft).toMatchObject({ slug: "reading-list", name: "Reading list" });
    expect(draft.notes.length).toBeGreaterThan(0);
  });

  it("reads back what it saved, code that does not compile included", () => {
    const broken = { ...draft, source: "export default () => <b" };
    expect(listDrafts(wikiOf(draftFields(broken)))).toEqual([broken]);
  });

  it("never reuses the slug of a draft or of an installed plugin", () => {
    const wiki = wikiOf(draftFields(draft), { title: packTitleOf("reading-list-2") });
    expect(newDraft(wiki, "Reading list").slug).toBe("reading-list-3");
  });

  it("opens an imported workshop plugin that has no draft, but not other plugins", () => {
    const pack = buildWorkshopPack({ ...draft, slug: "shared", name: "Shared" });
    const other = { title: packTitleOf("by-hand"), text: '{"tiddlers":{}}' };
    expect(listDrafts(wikiOf(pack, other)).map(({ slug }) => slug)).toEqual(["shared"]);
  });

  it("keeps edits to a plugin whose title the workshop could not have made", () => {
    const pack = buildWorkshopPack({ ...draft, slug: "my-pack" });
    const byHand = { ...pack, title: packTitleOf("MyPack"), text: pack.text.replaceAll("/my-pack", "/MyPack") };
    const [opened] = listDrafts(wikiOf(byHand));
    expect(opened).toMatchObject({ slug: "mypack", assets: draft.assets });
    const edited = { ...opened, source: "edited" };
    expect(listDrafts(wikiOf(byHand, draftFields(edited)))).toEqual([edited]);
  });

  it("notices a plugin that something else installed over the draft, until the draft is based on it", () => {
    const own = buildWorkshopPack(draft);
    const imported = buildWorkshopPack({ ...draft, source: "export default () => <b>Newer</b>;" });
    expect(otherVersion(draft, undefined)).toBeNull();
    expect(otherVersion(draft, own)).toBeNull();
    expect(otherVersion({ ...draft, source: "edited", installed: packMark(own) }, own)).toBeNull();
    expect(otherVersion({ ...draft, installed: packMark(own) }, imported)?.source).toContain("Newer");
    expect(otherVersion({ ...draft, installed: packMark(imported) }, imported)).toBeNull();
  });

  it("takes a tag of the user's choice for a name without Latin letters", () => {
    expect(newDraft(wikiOf(), "読書", "reading")).toMatchObject({ name: "読書", slug: "reading" });
  });

  it("skips damaged drafts instead of failing, and repairs partly damaged ones", () => {
    const bad = ["", "null", "[]", "{}", "{", '{"source":1}', '"text"'].map((text, n) => ({
      title: `${DRAFT_PREFIX}bad-${n}`,
      text,
    }));
    const nested = { title: `${DRAFT_PREFIX}../x`, text: '{"source":""}' };
    expect(listDrafts(wikiOf(...bad, nested))).toEqual([]);
    const partly = { title: `${DRAFT_PREFIX}half`, text: '{"source":"x","assets":[null,{"name":1}],"notes":"no"}' };
    expect(listDrafts(wikiOf(partly))).toMatchObject([{ slug: "half", name: "half", assets: [], notes: [] }]);
  });

  it("lists a draft it cannot read, and holds back its plugin so that no edit replaces the text", () => {
    const pack = buildWorkshopPack(draft);
    const cut = { ...draftFields(draft), text: draftFields(draft).text.slice(0, 40) };
    const wiki = wikiOf(cut, pack, draftFields({ ...draft, slug: "fine" }));
    expect(listDamaged(wiki)).toEqual([{ slug: "reading-list", text: cut.text }]);
    expect(listDrafts(wiki).map(({ slug }) => slug)).toEqual(["fine"]);
  });

  it("knows where a plugin stands", () => {
    const pack = buildWorkshopPack(draft);
    expect(draftStatus(draft, undefined, undefined, false)).toBe("draft");
    expect(draftStatus(draft, pack, undefined, false)).toBe("review");
    expect(draftStatus(draft, pack, pack.text, false)).toBe("on");
    expect(draftStatus(draft, pack, undefined, true)).toBe("off");
    expect(draftStatus({ ...draft, source: `${draft.source} ` }, pack, pack.text, false)).toBe("edited");
    expect(draftStatus({ ...draft, assets: [] }, pack, pack.text, false)).toBe("edited");
    expect(draftStatus({ ...draft, notes: [] }, pack, pack.text, false)).toBe("on");
  });
});
