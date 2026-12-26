import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/lib/api";
import type { ImportTiddlerFilesResult } from "../src/lib/types";
import TiddlerImportDropzone from "../src/TiddlerImportDropzone";
import { ReviewPage } from "../src/wiki/plugins/tiddly-srs/review-ui";

type Drop = (event: { payload: { type: string; paths: string[] } }) => void;
const webview = vi.hoisted(() => ({ drop: undefined as unknown }));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (handler: unknown) => {
      webview.drop = handler;
      return () => {};
    },
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (window as { __TW_TAURI_BRIDGE__?: unknown }).__TW_TAURI_BRIDGE__;
});

const WARNING = "Review progress from Anki is not imported. New cards start as new.";
const drop = (path: string) => act(async () => (webview.drop as Drop)({ payload: { type: "drop", paths: [path] } }));

describe("importing an Anki deck", () => {
  it("says before the import that review progress is left behind", async () => {
    render(<TiddlerImportDropzone />);
    await drop("/tmp/Spanish.APKG");
    expect((await screen.findByRole("alertdialog")).textContent).toContain(WARNING);
  });

  it("says nothing about Anki for other files", async () => {
    render(<TiddlerImportDropzone />);
    await drop("/tmp/notes.json");
    expect((await screen.findByRole("alertdialog")).textContent).not.toContain("Anki");
  });

  const importDeck = async (onReviewCards?: () => void, result?: ImportTiddlerFilesResult) => {
    vi.spyOn(api, "importTiddlerFiles").mockResolvedValue(
      result ?? {
        imported: ["perro"],
        counted: ["perro"],
        errors: [],
        cards: 2,
      },
    );
    const success = vi.spyOn(toast, "success");
    const onImported = vi.fn();
    render(<TiddlerImportDropzone onImported={onImported} onReviewCards={onReviewCards} />);
    await drop("/tmp/Spanish.apkg");
    await userEvent.click(await screen.findByRole("button", { name: "Import" }));
    await vi.waitFor(() => expect(onImported).toHaveBeenCalledOnce());
    return success;
  };

  it("counts the cards and offers to review them", async () => {
    const review = vi.fn();
    const success = await importDeck(review);
    expect(success).toHaveBeenCalledOnce();
    expect(success).toHaveBeenCalledWith("Imported 2 cards", {
      duration: 10000,
      action: { label: "Review", onClick: expect.any(Function) },
    });
    (success.mock.calls[0][1]?.action as unknown as { onClick: () => void }).onClick();
    expect(review).toHaveBeenCalledOnce();
  });

  it("claims no import when every note was kept as the user edited it", async () => {
    const notice = "Spanish.apkg: 1 edited note was kept as it is.";
    const warning = vi.spyOn(toast, "warning");
    const result = {
      imported: ["perro"],
      counted: ["perro"],
      errors: [],
      cards: 0,
      notices: [notice],
    };
    const success = await importDeck(undefined, result);
    expect(warning).toHaveBeenCalledWith(notice, { duration: 10000 });
    expect(success).not.toHaveBeenCalled();
  });

  it("names the other files next to the cards in one message", async () => {
    const result = {
      imported: ["perro", "ideas"],
      counted: ["perro"],
      errors: [],
      cards: 1,
    };
    const success = await importDeck(undefined, result);
    expect(success).toHaveBeenCalledOnce();
    expect(success.mock.calls[0][0]).toBe('Imported 1 card and "ideas"');
  });

  it("says how to review them while Flashcards is off", async () => {
    expect(await importDeck()).toHaveBeenCalledWith("Imported 2 cards", {
      duration: 10000,
      description: "Turn on Flashcards in Settings > Plugins to review them.",
    });
  });
});

const stubWiki = () => {
  const notes = new Map<string, Record<string, unknown>>();
  const listeners = new Set<() => void>();
  vi.stubGlobal("$tw", {
    wiki: {
      filterTiddlers: (filter: string) => {
        if (filter === "[has[anki-note-id]count[]]") return [String(notes.size)];
        return /^\[(all\[tiddlers\]|has\[anki-note-id\]\])/.test(filter) ? [...notes.keys()] : [];
      },
      getTiddler: (title: string) => (notes.has(title) ? { fields: notes.get(title) } : undefined),
      getTiddlerText: (_title: string, fallback = "") => fallback,
      renderText: (_to: string, _from: string, text: string) => text,
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    },
  });
  return (title: string, fields: Record<string, unknown>) =>
    act(() => {
      notes.set(title, fields);
      for (const listener of listeners) listener();
    });
};

describe("the review view", () => {
  it("has a button that imports an Anki deck through the same dialog", async () => {
    stubWiki();
    vi.spyOn(api, "pickApkgFiles").mockResolvedValue(["/tmp/Spanish.apkg"]);
    const { installTauriBridge } = await import("../src/wiki/bridge");
    installTauriBridge();
    render(
      <>
        <ReviewPage navigate={() => {}} />
        <TiddlerImportDropzone />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Import Anki deck" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain("Spanish.apkg");
  });

  it("has no such button where the app cannot import a deck", () => {
    stubWiki();
    render(<ReviewPage navigate={() => {}} />);
    expect(screen.queryByRole("button", { name: "Import Anki deck" })).toBeNull();
  });

  it("shows the cards of a deck that was imported while it was open", async () => {
    const add = stubWiki();
    render(<ReviewPage navigate={() => {}} />);
    expect(screen.getByText("All caught up")).toBeTruthy();
    await add("perro", {
      title: "perro",
      text: "perro :: dog",
      "anki-note-id": "1",
    });
    expect(screen.getByText("1 due")).toBeTruthy();
    expect(screen.getByRole("button", { name: /All cards/ }).textContent).toBe("All cards1");

    await add("perro", { title: "perro", text: "perro :: dog\n\ndog :: perro", "anki-note-id": "1" });
    expect(screen.getByText("2 due")).toBeTruthy();
  });
});
