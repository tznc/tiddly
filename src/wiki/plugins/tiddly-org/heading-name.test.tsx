import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { OrgItem } from "../../../lib/types";
import type { AgendaEntry } from "./agenda-core";
import { EntryRow } from "./agenda-ui";

let note = "";

const heading = (line: string, end?: string): OrgItem => {
  const bytes = (text: string) => new TextEncoder().encode(text).length;
  const start = note.indexOf(line);
  return {
    file: "Home",
    path: ["*Bills*", line.replace(/^\*+ TODO (?:\[#A\] )?/, "").replace(/\s+:\w+:$/, "")],
    start: bytes(note.slice(0, start)),
    end: bytes(end ? note.slice(0, note.indexOf(end)) : note),
    level: 2,
    todo: "TODO",
    done: false,
    priority: null,
    scheduled: "2026-12-29",
    deadline: null,
    closed: null,
    tags: [],
    id: null,
  };
};
const show = (item: OrgItem) => {
  const entry = {
    kind: "scheduled",
    title: "Home",
    todo: "TODO",
    priority: "",
    heading: item,
  } as unknown as AgendaEntry;
  render(<EntryRow cycle={() => {}} entry={entry} navigate={() => {}} showNote={false} />);
  return screen.getAllByRole("button")[1];
};

beforeEach(async () => {
  type Parsers = Record<string, new (type: string, text: string, options: object) => object>;
  const wiki = {
    addEventListener: () => {},
    getTiddler: () => ({ fields: { type: "text/x-org", text: note } }),
    getTiddlerText: (title: string) => (title === "Home" ? note : undefined),
    parseText: (type: string, text: string) => new parsers[type](type, text, { wiki }),
  };
  vi.stubGlobal("$tw", { wiki, utils: { registerFileType: () => {} } });
  const parsers = (await import("./org-parser")) as unknown as Parsers;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("formats a heading as its note does, and shows its progress as a pill", () => {
  note =
    "#+TITLE: Café ☕\n* Bills\n** TODO [#A] Buy *green* /paint/ [0/2] :home:\n- [X] roller\n- [ ] brush\n- [ ] tape\n** Next\n";
  const name = show(heading("** TODO [#A] Buy *green* /paint/ [0/2] :home:", "** Next"));
  expect(name.innerHTML.trim()).toBe("Buy <strong>green</strong> <em>paint</em>");
  expect(name.title).toBe("Home: Bills / Buy green paint");
  expect(screen.getByText("1/3").tagName).toBe("SPAN");
});

it("shows a link's words, without a link inside the row's button", () => {
  note = "* TODO Call [[https://bank.example][the bank]] about =IBAN= [50%]\n";
  const name = show(heading("* TODO Call"));
  expect(name.innerHTML.trim()).toBe("Call the bank about <code>IBAN</code>");
  expect(screen.getByText("50%")).toBeTruthy();
});

it("shows the name as listed while the note differs from the list", () => {
  note = "* TODO Pay\n";
  const item = { ...heading("* TODO Pay"), path: ["Paid *before*"] };
  expect(show(item).textContent).toBe("Paid *before*");
});
