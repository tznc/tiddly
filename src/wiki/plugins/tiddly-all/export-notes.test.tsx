import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NOTICE_EVENT, type Notice } from "../lib/notice";
import { AllListPage } from "./all-view";

const DOCS_MODULE = "$:/plugins/tiddly-app-docs/docs.js";

type Notes = Record<string, Record<string, unknown>>;

function setup(notes: Notes, { docs = true } = {}) {
  const bridge = {
    docs_formats: vi.fn(async () => [{ id: "pdf", extension: "pdf" }]),
    tw_get_status: vi.fn(async () => ({ wikiRootPath: "/wiki" })),
    docs_export: vi.fn(async (_request: unknown, [target]: string[], folder: string, stem: string) => [
      {
        target,
        path: `${folder}/${stem}.${target}`,
        error: null as string | null,
      },
    ]),
    docs_save_data: vi.fn(async (target: string, _data: string, folder: string, stem: string) => ({
      target,
      path: `${folder}/${stem}.${target}`,
      error: null,
    })),
  };
  vi.stubGlobal("__TW_TAURI_BRIDGE__", bridge);
  vi.stubGlobal("$tw", {
    wiki: {
      getTiddler: (title: string) => {
        if (title === DOCS_MODULE) return docs ? { fields: {} } : undefined;
        const fields = notes[title] && {
          title,
          type: "text/x-markdown",
          ...notes[title],
        };
        return fields && { fields, getFieldStrings: () => fields };
      },
      filterTiddlers: (filter: string) => (filter.startsWith("[all[tiddlers]!is") ? Object.keys(notes) : []),
      renderTiddler: () => "",
      renderText: () => "",
    },
  });
  render(<AllListPage navigate={() => {}} />);
  const keptFilter = screen.queryByRole("button", { name: "Clear filters" });
  if (keptFilter) fireEvent.click(keptFilter);
  return bridge;
}

const openDialog = async () => {
  await userEvent.click(screen.getByRole("button", { name: "Export these notes" }));
  await screen.findByRole("button", { name: "PDF", pressed: true });
};

const stems = (calls: unknown[][]) => calls.map((call) => call[3]);

describe("All page export", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("writes one file per listed note", async () => {
    const bridge = setup({
      "Trip plan": { text: "a" },
      "Trip log": { text: "b" },
      Recipe: { text: "c" },
    });
    await userEvent.type(screen.getByRole("textbox", { name: "Filter notes by title" }), "trip");
    await openDialog();
    expect(screen.getByRole("dialog", { name: "Export 2 notes" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Export 2 files" }));
    await screen.findByText("/wiki/exports/Trip plan.pdf");
    expect(screen.getByText("/wiki/exports/Trip log.pdf")).toBeTruthy();
    expect(stems(bridge.docs_export.mock.calls).sort()).toEqual(["Trip log", "Trip plan"]);
  });

  it("gives notes that would share a file name their own files", async () => {
    const bridge = setup({
      "a/b": { text: "1" },
      A_b: { text: "2" },
      Third: { text: "3", "doc-title": "a_b" },
    });
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: "JSON" }));
    await userEvent.click(screen.getByRole("button", { name: "Export 6 files" }));
    await waitFor(() => expect(bridge.docs_save_data).toHaveBeenCalledTimes(3));
    for (const calls of [bridge.docs_export.mock.calls, bridge.docs_save_data.mock.calls]) {
      const names = stems(calls).map((stem) => String(stem).replace("/", "_").toLowerCase());
      expect(new Set(names).size).toBe(3);
    }
  });

  it("names the note that failed and exports the rest", async () => {
    const bridge = setup({
      Broken: { text: "{{Missing}}" },
      Fine: { text: "ok" },
      Odd: { text: "x" },
    });
    bridge.docs_export.mockImplementation(async (_request, [target], folder, stem) => [
      stem === "Odd"
        ? { target, path: null as unknown as string, error: "pdf: bad font" }
        : { target, path: `${folder}/${stem}.${target}`, error: null },
    ]);
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: "Export 3 files" }));
    expect(await screen.findByText(/^Broken: Transcluded tiddler not found/)).toBeTruthy();
    expect(await screen.findByText("Odd: pdf: bad font")).toBeTruthy();
    expect(await screen.findByText("/wiki/exports/Fine.pdf")).toBeTruthy();
  });

  const listed = () =>
    screen
      .getAllByRole("listitem")
      .filter((item) => within(item).queryByLabelText(/^(Saved|Failed)$/))
      .map((item) => item.textContent);

  it("says how many files were saved and lists the failures first", async () => {
    const bridge = setup({ Alpha: { text: "1" }, Odd: { text: "2" }, Zulu: { text: "3" } });
    bridge.docs_export.mockImplementation(async (_request, [target], folder, stem) => [
      stem === "Odd"
        ? { target, path: null as unknown as string, error: "pdf: bad font" }
        : { target, path: `${folder}/${stem}.${target}`, error: null },
    ]);
    await openDialog();
    const summary = screen.getByRole("status");
    expect(summary.textContent).toBe("");
    await userEvent.click(screen.getByRole("button", { name: "Export 3 files" }));
    await waitFor(() => expect(summary.textContent).toBe("2 files saved, 1 not saved"));
    expect(summary.isConnected).toBe(true);
    expect(listed()).toEqual(["Odd: pdf: bad font", "/wiki/exports/Alpha.pdf", "/wiki/exports/Zulu.pdf"]);
  });

  it("counts every file of a note that failed as a whole", async () => {
    setup({ Broken: { text: "{{Missing}}" }, Fine: { text: "ok" } });
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: "JSON" }));
    await userEvent.click(screen.getByRole("button", { name: "CSV" }));
    await userEvent.click(screen.getByRole("button", { name: "Export 6 files" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("3 files saved, 3 not saved"));
    expect(listed()).toHaveLength(4);
    expect(listed()[0]).toMatch(/^Broken \(PDF, JSON, CSV\): Transcluded tiddler not found/);
  });

  it("says how many files were saved when none failed", async () => {
    setup({ One: { text: "1" }, Two: { text: "2" } });
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: "Export 2 files" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("2 files saved"));
    expect(screen.getByRole("status").className).not.toContain("sr-only");
  });

  it("stops writing when the dialog is closed", async () => {
    const bridge = setup({ One: { text: "1" }, Two: { text: "2" } });
    let finish = () => {};
    bridge.docs_export.mockImplementation(
      () => new Promise((resolve) => (finish = () => resolve([{ target: "pdf", path: "/p", error: null }]))),
    );
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: "Export 2 files" }));
    await userEvent.keyboard("{Escape}");
    finish();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bridge.docs_export).toHaveBeenCalledOnce();
    await openDialog();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("gives the focus back to its button after Escape", async () => {
    setup({ Recipe: { text: "c" } });
    await openDialog();
    await userEvent.keyboard("{Escape}");
    const button = screen.getByRole("button", { name: "Export these notes" });
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  const notices = () => {
    const said: string[] = [];
    const hear = (event: Event) => said.push((event as CustomEvent<Notice>).detail.text);
    window.addEventListener(NOTICE_EVENT, hear);
    return { said, stop: () => window.removeEventListener(NOTICE_EVENT, hear) };
  };

  it("says how many files were saved when closing the dialog stops the export", async () => {
    const bridge = setup({ One: { text: "1" }, Two: { text: "2" }, Three: { text: "3" } });
    let finish = () => {};
    bridge.docs_export
      .mockImplementationOnce(async (_request, [target]) => [{ target, path: "/one.pdf", error: null }])
      .mockImplementationOnce(
        (_request, [target]) =>
          new Promise((resolve) => (finish = () => resolve([{ target, path: "/two.pdf", error: null }]))),
      );
    const { said, stop } = notices();
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: "Export 3 files" }));
    await waitFor(() => expect(bridge.docs_export).toHaveBeenCalledTimes(2));
    await userEvent.keyboard("{Escape}");
    finish();
    await waitFor(() => expect(said).toEqual(["Export stopped: 2 of 3 files saved"]));
    expect(bridge.docs_export).toHaveBeenCalledTimes(2);
    stop();
  });

  const closeDuringFirstCall = async (notes: Notes, results: { path: string | null; error: string | null }) => {
    const bridge = setup(notes);
    let finish = () => {};
    bridge.docs_export.mockImplementation(
      (_request, [target]) =>
        new Promise((resolve) => (finish = () => resolve([{ target, ...(results as { path: string; error: null }) }]))),
    );
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: /^Export \d+ files?$/ }));
    await waitFor(() => expect(bridge.docs_export).toHaveBeenCalledOnce());
    await userEvent.keyboard("{Escape}");
    finish();
    return bridge;
  };

  it("says how the export ended when the dialog closes during the last file", async () => {
    const { said, stop } = notices();
    await closeDuringFirstCall({ Broken: { text: "{{Missing}}" }, Fine: { text: "ok" } }, { path: "/f", error: null });
    await waitFor(() => expect(said).toEqual(["Export finished: 1 file saved, 1 not saved"]));
    stop();
  });

  it("starts no further note after the dialog closes", async () => {
    const { said, stop } = notices();
    const notes = { Fine: { text: "ok" }, Odd: { text: "{{Missing}}" }, Worse: { text: "{{Missing}}" } };
    const bridge = await closeDuringFirstCall(notes, { path: "/f", error: null });
    await waitFor(() => expect(said).toEqual(["Export stopped: 1 of 3 files saved"]));
    expect(bridge.docs_export).toHaveBeenCalledOnce();
    stop();
  });

  it("says nothing when the dialog closes after the export is done", async () => {
    setup({ One: { text: "1" }, Two: { text: "2" } });
    const { said, stop } = notices();
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: "Export 2 files" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("2 files saved"));
    await userEvent.keyboard("{Escape}");
    expect(said).toEqual([]);
    stop();
  });

  it("names only the formats that a failed note did not save", async () => {
    const bridge = setup({ Odd: { text: "1" }, Fine: { text: "2" } });
    bridge.docs_formats.mockResolvedValue(["pdf", "docx", "html"].map((id) => ({ id, extension: id })));
    bridge.docs_export.mockImplementation(async (_request, [target], folder, stem) => {
      if (stem === "Odd" && target === "docx") throw new Error("boom");
      return [{ target, path: `${folder}/${stem}.${target}`, error: null }];
    });
    await openDialog();
    await userEvent.click(screen.getByRole("button", { name: "Word (DOCX)" }));
    await userEvent.click(screen.getByRole("button", { name: "HTML" }));
    await userEvent.click(screen.getByRole("button", { name: "Export 6 files" }));
    expect(await screen.findByText("Odd (Word (DOCX), HTML): boom")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("4 files saved, 2 not saved"));
  });

  it("offers no export when nothing is listed", async () => {
    setup({ Recipe: { text: "c" } });
    await userEvent.type(screen.getByRole("textbox", { name: "Filter notes by title" }), "trip");
    expect(
      (
        screen.getByRole("button", {
          name: "Export these notes",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("offers no export while the Documents plugin is off", () => {
    setup({ Recipe: { text: "c" } }, { docs: false });
    expect(screen.queryByRole("button", { name: "Export these notes" })).toBeNull();
  });
});
