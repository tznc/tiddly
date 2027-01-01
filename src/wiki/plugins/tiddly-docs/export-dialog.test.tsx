import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NOTICE_EVENT, type Notice } from "../lib/notice";
import { ExportButton } from "./export-dialog";

type Host = typeof globalThis & {
  $tw?: unknown;
  __TW_TAURI_BRIDGE__?: unknown;
};

const formats = ["pdf", "docx", "html"].map((id) => ({ id, extension: id }));

function setup(bridgeOverrides: Record<string, unknown> = {}) {
  const bridge = {
    docs_formats: vi.fn(async () => formats),
    tw_get_status: vi.fn(async () => ({ wikiRootPath: "/wiki" })),
    pick_folder: vi.fn(async () => "/chosen"),
    open_directory: vi.fn(async () => undefined),
    docs_export: vi.fn(async (_request: unknown, targets: string[], folder: string, stem: string) => {
      return targets.map((target) => ({
        target,
        path: `${folder}/${stem}.${target}`,
        error: null,
      }));
    }),
    docs_save_data: vi.fn(async (target: string, _data: string, folder: string, stem: string) => ({
      target,
      path: `${folder}/${stem}.${target}`,
      error: null,
    })),
    ...bridgeOverrides,
  };
  (window as unknown as Host).__TW_TAURI_BRIDGE__ = bridge;
  (globalThis as Host).$tw = {
    wiki: {
      getTiddler: (title: string) =>
        title === "Note"
          ? {
              fields: { title, type: "text/x-markdown", text: "Hello" },
              getFieldStrings: () => ({ title, type: "text/x-markdown", text: "Hello" }),
            }
          : undefined,
      renderTiddler: () => "",
    },
  };
  render(<ExportButton title="Note" />);
  return bridge;
}

const openDialog = async () => {
  await userEvent.click(screen.getByRole("button", { name: "Export" }));
  await screen.findByRole("dialog");
};

afterEach(() => {
  cleanup();
  delete (window as unknown as Host).__TW_TAURI_BRIDGE__;
  delete (globalThis as Host).$tw;
});

beforeEach(() => vi.clearAllMocks());

describe("ExportButton", () => {
  it("offers every format with PDF preselected", async () => {
    setup();
    await openDialog();
    expect(await screen.findByRole("button", { name: "PDF", pressed: true })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Word (DOCX)", pressed: false })).toBeTruthy();
    expect(screen.getByRole("button", { name: "HTML", pressed: false })).toBeTruthy();
  });

  it("exports the selected formats to the wiki's exports folder and lists the files", async () => {
    const bridge = setup();
    await openDialog();
    await userEvent.click(await screen.findByRole("button", { name: "HTML", pressed: false }));
    await userEvent.click(screen.getByRole("button", { name: "Export 2 files" }));
    await screen.findByText("/wiki/exports/Note.pdf");
    expect(screen.getByText("/wiki/exports/Note.html")).toBeTruthy();
    const request = {
      title: "Note",
      authors: [],
      sections: [{ title: null, format: "markdown", source: "Hello" }],
    };
    expect(bridge.docs_export.mock.calls).toEqual([
      [request, ["pdf"], "/wiki/exports", "Note"],
      [request, ["html"], "/wiki/exports", "Note"],
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Open folder" }));
    expect(bridge.open_directory).toHaveBeenCalledWith("/wiki/exports");
  });

  it("still writes every format of the note when the dialog closes during the export", async () => {
    let release = () => {};
    const docs_export = vi.fn(
      () => new Promise((resolve) => (release = () => resolve([{ target: "pdf", path: "/a", error: null }]))),
    );
    setup({ docs_export });
    await openDialog();
    await userEvent.click(await screen.findByRole("button", { name: "HTML", pressed: false }));
    await userEvent.click(screen.getByRole("button", { name: "Export 2 files" }));
    await waitFor(() => expect(docs_export).toHaveBeenCalledTimes(1));
    await userEvent.keyboard("{Escape}");
    release();
    await waitFor(() => expect(docs_export).toHaveBeenCalledTimes(2));
  });

  const lateNotices = async (docs_export: (...args: unknown[]) => Promise<unknown>, close = true) => {
    const texts: string[] = [];
    const listen = (event: Event) => texts.push((event as CustomEvent<Notice>).detail.text);
    window.addEventListener(NOTICE_EVENT, listen);
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const held = vi.fn(async (...args: unknown[]) => {
      await gate;
      return docs_export(...args);
    });
    const bridge = setup({ docs_export: held });
    await openDialog();
    await userEvent.click(await screen.findByRole("button", { name: "HTML", pressed: false }));
    await userEvent.click(screen.getByRole("button", { name: "TID (.tid)" }));
    await userEvent.click(screen.getByRole("button", { name: "Export 3 files" }));
    await waitFor(() => expect(held).toHaveBeenCalledTimes(1));
    if (close) await userEvent.keyboard("{Escape}");
    release();
    await waitFor(() => expect(bridge.docs_save_data.mock.calls.length + held.mock.calls.length).toBeGreaterThan(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    window.removeEventListener(NOTICE_EVENT, listen);
    return texts;
  };
  const written = async (...[, targets]: unknown[]) => [{ target: (targets as string[])[0], path: "/a", error: null }];
  const failed = async (...[, targets]: unknown[]) => [{ target: (targets as string[])[0], path: null, error: "bad" }];

  it("names the note and the failed formats when the export of a closed dialog fails", async () => {
    expect(await lateNotices(failed)).toEqual(["Export of “Note” failed: PDF, HTML"]);
  });

  it("names every format that was not written when the export of a closed dialog throws", async () => {
    const texts: string[] = [];
    const listen = (event: Event) => texts.push((event as CustomEvent<Notice>).detail.text);
    window.addEventListener(NOTICE_EVENT, listen);
    let fail = () => {};
    const docs_export = vi.fn(() => new Promise((_, reject) => (fail = () => reject(new Error("boom")))));
    setup({ docs_export });
    await openDialog();
    await userEvent.click(await screen.findByRole("button", { name: "HTML", pressed: false }));
    await userEvent.click(screen.getByRole("button", { name: "Export 2 files" }));
    await waitFor(() => expect(docs_export).toHaveBeenCalledTimes(1));
    await userEvent.keyboard("{Escape}");
    fail();
    await waitFor(() => expect(texts).toEqual(["Export of “Note” failed: PDF, HTML"]));
    window.removeEventListener(NOTICE_EVENT, listen);
  });

  it("says once that the export of a closed dialog finished", async () => {
    expect(await lateNotices(written)).toEqual(["Export of “Note” finished: 3 files saved"]);
  });

  it("gives no notice while the dialog is open, whether the export fails or not", async () => {
    expect(await lateNotices(failed, false)).toEqual([]);
    cleanup();
    expect(await lateNotices(written, false)).toEqual([]);
  });

  it.each(["Escape", "a click outside"])("gives the focus back to the button after %s", async (way) => {
    setup();
    await openDialog();
    if (way === "Escape") await userEvent.keyboard("{Escape}");
    else await userEvent.click(document.querySelector(".z-\\[1000\\]") as Element);
    const button = screen.getByRole("button", { name: "Export" });
    await waitFor(() => expect(document.activeElement).toBe(button));
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("gives the focus to the note's More button when the note menu opened the dialog", async () => {
    setup();
    cleanup();
    const frame = document.body.appendChild(document.createElement("div"));
    frame.className = "tc-tiddler-frame";
    frame.innerHTML = '<button aria-haspopup="menu">more</button><div class="tiddly-note-menu"></div>';
    render(<ExportButton title="Note" />, { container: frame.lastElementChild as HTMLElement });
    await openDialog();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(frame.firstElementChild));
    cleanup();
    frame.remove();
  });

  it("exports the note's fields next to the documents", async () => {
    const bridge = setup();
    await openDialog();
    expect(await screen.findByRole("group", { name: /^TiddlyWiki data/ })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "TID (.tid)", pressed: false }));
    await userEvent.click(screen.getByRole("button", { name: "Export 2 files" }));
    await screen.findByText("/wiki/exports/Note.tid");
    expect(screen.getByText("/wiki/exports/Note.pdf")).toBeTruthy();
    expect(bridge.docs_export).toHaveBeenCalledOnce();
    expect(bridge.docs_save_data.mock.calls).toEqual([
      ["tid", "title: Note\ntype: text/x-markdown\n\nHello", "/wiki/exports", "Note"],
    ]);
  });

  it("shows why a note does not fit in a .tid file, and still exports the rest", async () => {
    const bridge = setup();
    const { wiki } = (globalThis as Host).$tw as { wiki: { getTiddler: (title: string) => object } };
    const fields = { title: "Note", quote: "one\ntwo", text: "" };
    wiki.getTiddler = () => ({ fields, getFieldStrings: () => fields });
    await openDialog();
    await userEvent.click(await screen.findByRole("button", { name: "TID (.tid)" }));
    await userEvent.click(screen.getByRole("button", { name: "JSON" }));
    await userEvent.click(screen.getByRole("button", { name: "Export 3 files" }));
    expect(await screen.findByText(/cannot hold the field “quote”/)).toBeTruthy();
    expect(await screen.findByText("/wiki/exports/Note.json")).toBeTruthy();
    expect(bridge.docs_save_data).toHaveBeenCalledOnce();
  });

  it("shows the error of each failed format", async () => {
    setup({
      docs_export: vi.fn(async () => [{ target: "pdf", path: null, error: "pdf: bad font" }]),
    });
    await openDialog();
    await userEvent.click(await screen.findByRole("button", { name: "Export 1 file" }));
    expect(await screen.findByText("pdf: bad font")).toBeTruthy();
  });

  it("exports to a chosen folder, and does nothing when the picker is cancelled", async () => {
    const bridge = setup({
      pick_folder: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce("/chosen"),
    });
    await openDialog();
    await userEvent.click(await screen.findByRole("radio", { name: /Choose a folder/ }));
    await userEvent.click(screen.getByRole("button", { name: "Export 1 file" }));
    expect(bridge.docs_export).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Export 1 file" }));
    await waitFor(() => expect(bridge.docs_export).toHaveBeenCalledWith(expect.anything(), ["pdf"], "/chosen", "Note"));
  });

  it("explains when no folder picker exists (mobile)", async () => {
    const bridge = setup({
      pick_folder: vi.fn(async () => Promise.reject("Choosing a folder needs a computer")),
    });
    await openDialog();
    await userEvent.click(await screen.findByRole("radio", { name: /Choose a folder/ }));
    await userEvent.click(screen.getByRole("button", { name: "Export 1 file" }));
    expect(await screen.findByText("Choosing a folder needs a computer")).toBeTruthy();
    expect(bridge.docs_export).not.toHaveBeenCalled();
  });

  it("announces the count of one or two files of one note without showing it", async () => {
    setup();
    await openDialog();
    const summary = screen.getByRole("status");
    await userEvent.click(await screen.findByRole("button", { name: "Export 1 file" }));
    await waitFor(() => expect(summary.textContent).toBe("1 file saved"));
    expect(summary.className).toContain("sr-only");
  });

  it("shows the count of three files of one note that failed as a whole", async () => {
    setup({ docs_export: vi.fn(async () => Promise.reject("boom")) });
    await openDialog();
    await userEvent.click(await screen.findByRole("button", { name: "HTML" }));
    await userEvent.click(screen.getByRole("button", { name: "Word (DOCX)" }));
    await userEvent.click(screen.getByRole("button", { name: "Export 3 files" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("0 files saved, 3 not saved"));
    expect(screen.getByRole("status").className).not.toContain("sr-only");
    expect(screen.getByText("boom")).toBeTruthy();
  });

  it("disables export when no format is selected", async () => {
    setup();
    await openDialog();
    await userEvent.click(await screen.findByRole("button", { name: "PDF", pressed: true }));
    expect((screen.getByRole("button", { name: "Export" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("ExportButton with a drawing", () => {
  it("sends its picture to every format", async () => {
    const bridge = setup({
      docs_formats: vi.fn(async () => ["pdf", "docx", "latex"].map((id) => ({ id, extension: id }))),
    });
    const fields: Record<string, Record<string, string>> = {
      Note: { type: "application/vnd.excalidraw+json", text: '{"elements":[{"id":"a","type":"rectangle"}]}' },
      "$:/plugins/tiddly-app-excalidraw/editor.js": {},
    };
    const renderPng = vi.fn(async () => new Blob(["png"], { type: "image/png" }));
    const classes: Record<string, unknown> = {};
    class Widget {
      parentDomNode!: Element;
      domNodes: Node[] = [];
      document = document;
      computeAttributes() {}
      getVariable = () => "Note";
      getAttribute = (_name: string, fallback: string) => fallback;
    }
    (globalThis as Host).$tw = {
      wiki: {
        getTiddler: (title: string) => (fields[title] ? { fields: fields[title] } : undefined),
        renderText: () => {
          const parent = document.createElement("div");
          const Picture = classes.excalidraw as new () => { render(parent: Element, next: null): void };
          new Picture().render(parent, null);
          return parent.innerHTML;
        },
      },
      modules: { execute: () => ({ renderPng }), forEachModuleOfType: () => {} },
      rootWidget: { constructor: Widget, widgetClasses: classes },
    };
    await openDialog();
    for (const label of [/PDF/, /Word/, /LaTeX/]) {
      const format = await screen.findByRole("button", { name: label });
      if (format.getAttribute("aria-pressed") !== "true") await userEvent.click(format);
    }
    await userEvent.click(screen.getByRole("button", { name: /Export 3 files/ }));
    await waitFor(() => expect(bridge.docs_export).toHaveBeenCalledTimes(3));
    for (const [request] of bridge.docs_export.mock.calls) {
      const [{ source }] = (request as { sections: { source: string }[] }).sections;
      expect(source).toContain('src="data:image/png;base64,');
    }
    expect(renderPng).toHaveBeenCalledTimes(1);
    expect(classes).toEqual({});
  });
});
