import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeEach, describe, expect, it } from "vitest";

import { parseTid } from "../../../build/first-party-packs";
import { createNote, listNoteTypes, noteTypeOf, type NoteTypeTw, type NoteTypeWidget } from "../lib/note-types";
import { BOARD_TAG, parseBoard } from "./board-core";
import { relink } from "./relinker";

const DIR = "src/wiki/plugins/tiddly-board/tiddlers";
const BODY = "[all[shadows+tiddlers]tag[$:/tags/ViewTemplateBodyFilter]!is[draft]get[text]]";

interface Tw extends NoteTypeTw {
  boot: { argv: string[]; boot(done: () => void): void };
  rootWidget: NoteTypeWidget & {
    makeFakeWidgetWithVariables(variables: Record<string, string>): unknown;
  };
  wiki: Parameters<typeof relink>[0] &
    NoteTypeTw["wiki"] & {
      filterTiddlers(filter: string, widget?: unknown): string[];
      getTiddlerText(title: string): string;
    };
}

let tw: Tw;

beforeEach(async () => {
  tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  for (const file of readdirSync(DIR)) tw.wiki.addTiddler(parseTid(readFileSync(`${DIR}/${file}`, "utf8")));
});

/** @vitest-environment node (boots real TiddlyWiki) */
describe("tiddly-board plugin", () => {
  it("draws board tiddlers before any other body template, and leaves drafts and other types alone", () => {
    tw.wiki.addTiddler({
      title: "Editor",
      tags: "$:/tags/ViewTemplateBodyFilter",
      "list-before": "$:/config/ViewTemplateBodyFilters/default",
      text: "[[editor]]",
    });
    const body = (title: string) =>
      tw.wiki.filterTiddlers(
        `[<currentTiddler>] :cascade${BODY}`,
        tw.rootWidget.makeFakeWidgetWithVariables({ currentTiddler: title }),
      )[0];
    const board = (title: string, fields = {}) => tw.wiki.addTiddler({ title, tags: BOARD_TAG, text: "", ...fields });
    board("A");
    board("B", { type: "text/x-markdown" });
    board("C", { type: "application/json" });
    board("D", { "draft.of": "A" });
    const template = "$:/plugins/tiddly-app-board/ViewTemplateBody";
    expect(["A", "B", "C", "D"].map(body)).toEqual([template, template, "editor", "editor"]);
  });

  it("offers a Board kind of note that starts with three columns", () => {
    const kind = listNoteTypes(tw.wiki).find((type) => type.name === "Board")!;
    expect(kind).toMatchObject({ icon: "square-kanban", command: "New board" });
    createNote(tw, tw.rootWidget, kind);
    const { text, tags } = tw.wiki.getTiddler("Untitled")!.fields;
    expect(tags).toEqual([BOARD_TAG]);
    expect(parseBoard({ text: String(text), type: "" }).columns.map((column) => column.name)).toEqual([
      "To do",
      "Doing",
      "Done",
    ]);
  });

  it("names a board by its kind, so that lists need not show its tag", () => {
    expect(noteTypeOf(listNoteTypes(tw.wiki), { tags: [BOARD_TAG, "home"] })?.name).toBe("Board");
  });

  it("keeps a renamed note's card on every board, and changes no other note", () => {
    tw.wiki.addTiddler({ title: "One", tags: BOARD_TAG, text: "! A\n* [[Old]]" });
    tw.wiki.addTiddler({ title: "Two", tags: BOARD_TAG, text: "# A\n\n- [Old](<#Old>)", type: "text/x-markdown" });
    tw.wiki.addTiddler({ title: "Note", text: "* [[Old]]" });
    relink(tw.wiki, "Old", "New");
    expect(tw.wiki.getTiddlerText("One")).toBe("! A\n* [[New]]");
    expect(tw.wiki.getTiddlerText("Two")).toBe("# A\n\n- [New](<#New>)");
    expect(tw.wiki.getTiddlerText("Note")).toBe("* [[Old]]");
  });
});
