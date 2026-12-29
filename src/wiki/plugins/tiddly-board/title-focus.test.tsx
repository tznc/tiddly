import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRequire } from "node:module";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TitleEditor } from "../tiddly-editor/title-editor";
import { BoardView, type BoardWiki } from "./board";
import { BOARD_TAG } from "./board-core";

const require = createRequire(import.meta.url);
type Tw = {
  boot: { argv: string[]; boot(done: () => void): void };
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: BoardWiki;
};

let tw: Tw;

interface NoteProps {
  name: string;
  board?: string;
  editor?: boolean;
}

function Note({ name, board, editor }: NoteProps) {
  const [title, setTitle] = useState(name);
  return (
    <div className="tc-tiddler-frame" data-tiddler-title={title} key={title}>
      <TitleEditor tiddlerTitle={title} onRenamed={(_old, renamed) => setTimeout(() => setTitle(renamed), 20)} />
      {editor && <div aria-label="Text" className="ProseMirror" contentEditable tabIndex={0} />}
      <BoardView Tiddler={tw.Tiddler} navigate={() => {}} renderText={() => {}} title={board ?? title} wiki={tw.wiki} />
    </div>
  );
}

const open = async (props: NoteProps, text = "! To do\n\n! Doing\n") => {
  tw.wiki.addTiddler(new tw.Tiddler({ title: props.board ?? props.name, tags: BOARD_TAG, text }));
  if (props.board) tw.wiki.addTiddler(new tw.Tiddler({ title: props.name, text: "" }));
  render(<Note {...props} />);
  await act(async () => {});
  return userEvent.setup();
};
const title = () => screen.getByRole("textbox", { name: "Title" });
const firstAddCard = () => screen.getAllByRole("button", { name: "Add card" })[0];

beforeEach(async () => {
  vi.stubGlobal("window", undefined);
  tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  vi.unstubAllGlobals();
  vi.stubGlobal("$tw", tw);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Enter in the title of a board", () => {
  it("goes to the first Add card of a new board, after its frame is built again", async () => {
    const user = await open({ name: "Untitled" });
    await user.click(title());
    await user.keyboard("Sprint{Enter}");
    await waitFor(() => expect(title().textContent).toBe("Sprint"));
    await waitFor(() => expect(document.activeElement).toBe(firstAddCard()));
  });

  it("goes to the first Add card of a board with cards and an unchanged title", async () => {
    const user = await open({ name: "Plan" }, "! To do\n* [[Buy paint]]\n\n! Done\n");
    await user.click(title());
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(firstAddCard());
  });

  it("goes to Add column on a board without columns", async () => {
    const user = await open({ name: "Plan" }, "");
    await user.click(title());
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add column" }));
  });

  it("leaves Tab to the browser", async () => {
    const user = await open({ name: "Plan" });
    await user.click(title());
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Column actions for To do" }));
  });

  it("goes to the text of a note that embeds a board", async () => {
    const user = await open({ name: "Home", board: "Plan", editor: true });
    await user.click(title());
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(screen.getByLabelText("Text"));
  });

  it("does not jump into a board that a note without text editor embeds", async () => {
    const user = await open({ name: "Home", board: "Plan" });
    await user.click(title());
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(document.body);
  });
});
