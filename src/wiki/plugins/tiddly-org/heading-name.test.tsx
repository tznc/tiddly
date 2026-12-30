import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { OrgItem } from "../../../lib/types";
import type { AgendaEntry } from "./agenda-core";
import { EntryRow } from "./agenda-ui";
import { TaskCard } from "./todo-board-ui";

declare const $tw: object;

let note = "";

const heading = (line: string): OrgItem => {
  const bytes = (text: string) => new TextEncoder().encode(text).length;
  const start = note.indexOf(line);
  const next = note.indexOf("\n*", start) + 1;
  return {
    file: "Home",
    path: ["*Bills*", line.replace(/^\*+ TODO (?:\[#A\] )?/, "").replace(/\s+:\w+:$/, "")],
    start: bytes(note.slice(0, start)),
    end: bytes(next ? note.slice(0, next) : note),
    level: line.indexOf(" "),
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
  return screen.getAllByRole("button")[0];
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
  const name = show(heading("** TODO [#A] Buy *green* /paint/ [0/2] :home:"));
  expect(name.innerHTML.trim()).toBe("Buy <strong>green</strong> <em>paint</em>");
  expect(name.title).toBe("Home: Bills / Buy green paint");
  expect(screen.getByText("1/3").tagName).toBe("SPAN");
});

it("shows a link's words, without a link inside the row's button", () => {
  note = "* TODO Call [[https://bank.example][the bank]] about =IBAN= [50%]\n";
  const name = show(heading("* TODO Call [[https://bank.example][the bank]] about =IBAN= [50%]"));
  expect(name.innerHTML.trim()).toBe("Call the bank about <code>IBAN</code>");
  expect(screen.getByText("50%")).toBeTruthy();
});

it("shows the name as listed while the note differs from the list", () => {
  note = "* TODO Pay\n";
  const item = { ...heading("* TODO Pay"), path: ["Paid *before*"] };
  expect(show(item).textContent).toBe("Paid *before*");
});

it("counts the subheadings, up to the next heading of its level", () => {
  note = "* TODO Ask *them* [/]\n** DONE Find\n*** TODO Deeper\n** TODO Call\n* DONE Other\n** DONE Sub\n";
  show(heading("* TODO Ask *them* [/]"));
  expect(screen.getByText("1/2")).toBeTruthy();
});

it("formats a task board card the same way", () => {
  note = "* TODO [#A] Buy *green* paint [/] :home:\n- [X] roller\n- [ ] brush\n";
  const item = heading("* TODO [#A] Buy *green* paint [/] :home:");
  const navigate = vi.fn();
  render(
    <TaskCard
      card={{ title: "Home", todo: "TODO", priority: "A", heading: item }}
      done
      dragKey="1"
      navigate={navigate}
    />,
  );
  const name = screen.getByRole("button");
  expect(name.innerHTML).toContain("Buy <strong>green</strong> paint");
  expect(name.textContent).not.toContain("*");
  expect(name.title).toBe("Home: Bills / Buy green paint");
  expect(screen.getByText("1/2").title).toBe("Subtasks done");
  fireEvent.click(name);
  expect(navigate).toHaveBeenCalledWith("Home");
});

it("reads a section only for a name that counts it, and once", () => {
  note = "* TODO Plain\n- [ ] a\n* TODO Buy *milk*\n- [ ] b\n";
  const parse = vi.spyOn(($tw as { wiki: { parseText(type: string, text: string): object } }).wiki, "parseText");
  show(heading("* TODO Plain"));
  expect(parse).not.toHaveBeenCalled();
  cleanup();
  show(heading("* TODO Buy *milk*"));
  cleanup();
  note = note.replace("Plain", "Changed");
  show(heading("* TODO Buy *milk*"));
  expect(parse.mock.calls.map(([, text]) => text)).toEqual(["* TODO Buy *milk*"]);
});

it("counts without parsing the prose of the section", () => {
  const prose = "Some words about it. ".repeat(20);
  note = `* TODO Paint *it* [/]\nSCHEDULED: <2026-12-29>\n:PROPERTIES:\n:A: b\n:END:\n${prose}\n- [X] a ${prose}\n  ${prose}\n  - [ ] deeper\n\n${prose}\n#+begin_src org\n- [ ] shown\n#+end_src\n1. [ ] b\n- [@3] [-] c\n`;
  const parse = vi.spyOn(($tw as { wiki: { parseText(type: string, text: string): object } }).wiki, "parseText");
  show(heading("* TODO Paint *it* [/]"));
  expect(screen.getByText("1/3")).toBeTruthy();
  expect(parse.mock.calls[0][1]).not.toContain("words");
  cleanup();
  note = note.replaceAll("words", "changes");
  show(heading("* TODO Paint *it* [/]"));
  expect(parse).toHaveBeenCalledTimes(1);
});
