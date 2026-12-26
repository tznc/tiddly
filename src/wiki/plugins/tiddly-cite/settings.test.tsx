import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CiteSourceStatus } from "../../bridge";
import { AUTO_BIBLIOGRAPHY_CONFIG, STYLE_CONFIG } from "./config";
import { type CiteSettingsApi, CitationSettingsDialog, type SettingsWiki } from "./settings";

const setup = (sources: CiteSourceStatus[], zoteroError: string | null = null) => {
  let current = sources;
  const api: CiteSettingsApi = {
    cite_sources: vi.fn(async () => current),
    cite_add_source: vi.fn(async (path: string) => {
      current = [...current, { path, entries: path === "zotero" ? 0 : 3, skipped: 0, error: null }];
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
  render(<CitationSettingsDialog api={api} onOpenChange={() => {}} open wiki={wiki} />);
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
    setup([{ path: "zotero", entries: 0, skipped: 0, error: "Zotero is not running" }], "Zotero is not running");
    expect(await screen.findByText("Zotero is not running")).toBeTruthy();
  });

  it("lists library files with their entries and errors, and removes one", async () => {
    const { api, user } = setup([
      { path: "/papers/library.bib", entries: 12, skipped: 0, error: null },
      { path: "/papers/old.ris", entries: 3, skipped: 1, error: null },
      { path: "/papers/big.ris", entries: 3, skipped: 2, error: null },
      {
        path: "/papers/broken.json",
        entries: 0,
        skipped: 0,
        error: "Weavon wrote invalid CSL-JSON",
      },
    ]);
    const row = (await screen.findByText("/papers/library.bib")).closest("li")!;
    expect(within(row).getByText("12 sources")).toBeTruthy();
    expect(screen.getByText("3 sources, 1 entry skipped (unreadable or without a key)")).toBeTruthy();
    expect(screen.getByText("3 sources, 2 entries skipped (unreadable or without a key)")).toBeTruthy();
    expect(await screen.findByText("Weavon wrote invalid CSL-JSON")).toBeTruthy();
    await user.click(within(row).getByRole("button", { name: "Remove" }));
    expect(api.cite_remove_source).toHaveBeenCalledWith("/papers/library.bib");
    await waitFor(() => expect(screen.queryByText("/papers/library.bib")).toBeNull());
  });

  it("adds library files chosen in the file dialog", async () => {
    const { api, user } = setup([]);
    await user.click(await screen.findByRole("button", { name: "Add library file…" }));
    expect(api.cite_add_source).toHaveBeenCalledWith("/papers/new.bib");
    expect(await screen.findByText("/papers/new.bib")).toBeTruthy();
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
});
