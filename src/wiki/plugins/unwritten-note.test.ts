import { describe, expect, it } from "vitest";
import {
  prepareUnwrittenNote,
  eraseUnwrittenNote,
  readUnwrittenNote,
  writeUnwrittenNote,
  type UnwrittenNoteTw,
} from "./unwritten-note";

type Fields = Record<string, unknown>;

export function fakeTw(notes: Fields[] = []) {
  const store = new Map(notes.map((fields) => [String(fields.title), { fields }]));
  class Tiddler {
    fields: Fields;
    constructor(...parts: unknown[]) {
      this.fields = Object.assign({}, ...parts);
    }
  }
  const tw: UnwrittenNoteTw = {
    Tiddler,
    wiki: {
      getTiddler: (title) => store.get(title),
      getTiddlerText: (title, defaultText = "") => String(store.get(title)?.fields.text ?? defaultText),
      addTiddler: (tiddler) => void store.set(String((tiddler as Tiddler).fields.title), tiddler as Tiddler),
      deleteTiddler: (title) => void store.delete(title),
    },
  };
  return { tw, titles: () => [...store.keys()].filter((title) => !title.startsWith("$:/temp/")) };
}

describe("unwritten note", () => {
  const entry = { title: "Today", text: "How was it?", tags: ["Journal"] };

  it("keeps a prepared note out of the wiki until its text changes", () => {
    const { tw, titles } = fakeTw();
    prepareUnwrittenNote(tw, entry);
    expect(titles()).toEqual([]);
    expect(readUnwrittenNote(tw.wiki, "Today")).toEqual(entry);
    writeUnwrittenNote(tw, "Today", "How was it?");
    expect(titles()).toEqual([]);
  });

  it("creates the note with its prepared fields and dates on the first edit", () => {
    const { tw, titles } = fakeTw();
    prepareUnwrittenNote(tw, entry);
    writeUnwrittenNote(tw, "Today", "Good.");
    expect(titles()).toEqual(["Today"]);
    expect(tw.wiki.getTiddler("Today")?.fields).toMatchObject({
      text: "Good.",
      tags: ["Journal"],
      created: expect.any(Date),
      modified: expect.any(Date),
    });
    expect(readUnwrittenNote(tw.wiki, "Today")).toBeUndefined();
  });

  it("leaves an existing note alone", () => {
    const { tw } = fakeTw([{ title: "Today", text: "Written" }]);
    prepareUnwrittenNote(tw, entry);
    writeUnwrittenNote(tw, "Today", "Other");
    expect(tw.wiki.getTiddlerText("Today")).toBe("Written");
  });
  it("takes the note back when everything typed is erased", () => {
    const { tw, titles } = fakeTw();
    prepareUnwrittenNote(tw, entry);
    writeUnwrittenNote(tw, "Today", "Oops");
    expect(eraseUnwrittenNote(tw, entry, "Oop")).toBe(false);
    expect(titles()).toEqual(["Today"]);
    expect(eraseUnwrittenNote(tw, entry, "How was it?")).toBe(true);
    expect(titles()).toEqual([]);
    expect(readUnwrittenNote(tw.wiki, "Today")).toEqual(entry);
  });
});
