import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CiteSourceStatus } from "../../bridge";
import { AUTO_BIBLIOGRAPHY_CONFIG, LIBRARY_STATE, STYLE_CONFIG } from "./config";
import { type CiteSettingsApi, CitationSettingsDialog, type SettingsWiki } from "./settings";

const setup = (sources: CiteSourceStatus[], zoteroError: string | null = null, onOpenChange = () => {}) => {
  let current = sources;
  const api: CiteSettingsApi = {
    cite_sources: vi.fn(async () => current),
    cite_add_source: vi.fn(async (path: string) => {
      current = [...current, { path, entries: path === "zotero" ? 0 : 3, error: null }];
      return current;
    }),
    cite_remove_source: vi.fn(async (path: string) => {
      current = current.filter((source) => source.path !== path);
      return current;
    }),
    cite_styles: vi.fn(async () => [
      { id: "apa", title: "APA 7th edition" },
      { id: "ieee", title: "IEEE" },
    ]),
    zotero_status: vi.fn(async () => ({
      localApi: zoteroError === null,
      betterBibtex: zoteroError === null,
      error: zoteroError,
    })),
    pick_bibliography_files: vi.fn(async () => ["/papers/new.bib"]),
  };
  const texts = new Map<string, string>();
  const wiki: SettingsWiki = {
    getText: (title) => texts.get(title) ?? "",
    setText: vi.fn((title: string, text: string) => void texts.set(title, text)),
  };
  render(<CitationSettingsDialog api={api} onOpenChange={onOpenChange} open wiki={wiki} />);
  return { api, wiki, texts, user: userEvent.setup() };
};

describe("CitationSettingsDialog", () => {
  afterEach(cleanup);

  it("turns Zotero on as a source and shows whether it answers", async () => {
    const { api, user } = setup([]);
    await screen.findByText("Zotero is running with Better BibTeX.");
    await user.click(screen.getByRole("switch", { name: "Use Zotero on this computer" }));
    expect(api.cite_add_source).toHaveBeenCalledWith("zotero");
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Use Zotero on this computer" }).getAttribute("aria-checked")).toBe(
        "true",
      ),
    );
  });

  it("explains why Zotero cannot be used", async () => {
    setup([{ path: "zotero", entries: 0, error: "Zotero is not running" }], "Zotero is not running");
    expect(await screen.findByText("Zotero is not running")).toBeTruthy();
  });

  it("lists library files with their entries and errors, and removes one", async () => {
    const { api, user } = setup([
      { path: "/papers/library.bib", entries: 12, error: null },
      {
        path: "/papers/broken.json",
        entries: 0,
        error: "Weavon wrote invalid CSL-JSON",
      },
    ]);
    const row = (await screen.findByText("library.bib")).closest("li")!;
    expect(within(row).getByText("/papers")).toBeTruthy();
    expect(within(row).getByTitle("/papers/library.bib")).toBeTruthy();
    expect(within(row).getByText("12 sources")).toBeTruthy();
    expect(await screen.findByText("Weavon wrote invalid CSL-JSON")).toBeTruthy();
    await user.click(within(row).getByRole("button", { name: "Remove library.bib" }));
    expect(api.cite_remove_source).toHaveBeenCalledWith("/papers/library.bib");
    await waitFor(() => expect(screen.queryByText("library.bib")).toBeNull());
  });

  it("tells open notes that the sources changed", async () => {
    const { user, wiki } = setup([{ path: "/papers/library.bib", entries: 12, error: null }]);
    await user.click(await screen.findByRole("button", { name: "Remove library.bib" }));
    await waitFor(() => expect(wiki.setText).toHaveBeenCalledWith(LIBRARY_STATE, expect.any(String)));
  });

  it("tells open notes that the sources changed", async () => {
    const { user, wiki } = setup([{ path: "/papers/library.bib", entries: 12, error: null }]);
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(wiki.setText).toHaveBeenCalledWith(LIBRARY_STATE, expect.any(String)));
  });

  it("adds library files chosen in the file dialog", async () => {
    const { api, user } = setup([]);
    await user.click(await screen.findByRole("button", { name: "Add library file…" }));
    expect(api.cite_add_source).toHaveBeenCalledWith("/papers/new.bib");
    expect(await screen.findByText("new.bib")).toBeTruthy();
  });

  it("saves the citation style, APA by default", async () => {
    const { texts, user } = setup([]);
    const select = (await screen.findByLabelText("Citation style")) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("apa"));
    await user.selectOptions(select, "ieee");
    expect(texts.get(STYLE_CONFIG)).toBe("ieee");
  });

  it("turns on the reference list at the end of notes", async () => {
    const { texts, user } = setup([]);
    await user.click(
      await screen.findByRole("switch", {
        name: "List references at the end of notes",
      }),
    );
    expect(texts.get(AUTO_BIBLIOGRAPHY_CONFIG)).toBe("yes");
  });

  it("keeps the error of each file that failed, after a later file succeeds", async () => {
    const { api, user } = setup([]);
    vi.mocked(api.pick_bibliography_files).mockResolvedValue(["/a.txt", "/b.txt", "/c.bib"]);
    vi.mocked(api.cite_add_source)
      .mockRejectedValueOnce("Not a bibliography file: /a.txt")
      .mockRejectedValueOnce("Not a bibliography file: /b.txt");
    await user.click(await screen.findByRole("button", { name: "Add library file…" }));
    await waitFor(() => expect(api.cite_add_source).toHaveBeenCalledTimes(3));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Not a bibliography file: /a.txt\nNot a bibliography file: /b.txt");
    expect(screen.getByRole("button", { name: "Add library file…" }).nextElementSibling).toBe(alert);
  });

  it("survives an error that clears where scrollIntoView returns a Promise", async () => {
    const scrollIntoView = vi.fn(() => Promise.resolve());
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const { api, user } = setup([]);
      vi.mocked(api.cite_add_source).mockRejectedValueOnce("Not a bibliography file: /a.txt");
      const add = await screen.findByRole("button", { name: "Add library file…" });
      await user.click(add);
      await screen.findByRole("alert");
      expect(scrollIntoView).toHaveBeenCalled();
      await user.click(add);
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
      expect(screen.getByRole("dialog")).toBeTruthy();
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("closes with Done", async () => {
    const onOpenChange = vi.fn();
    const { user } = setup([], null, onOpenChange);
    await user.click(await screen.findByRole("button", { name: "Done" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("takes the focus itself on open, so Enter does not turn Zotero on", async () => {
    const { api, user } = setup([]);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    await user.keyboard("{Enter}");
    expect(api.cite_add_source).not.toHaveBeenCalled();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("switch", { name: "Use Zotero on this computer" }));
  });
});
