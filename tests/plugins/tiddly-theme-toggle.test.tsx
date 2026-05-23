import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twGetTiddler } from "../../src/lib/api";
import { TestWiki } from "../test-utils";
import { emitEvent } from "../setup";

describe("theme toggle integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    cleanup();
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("toggles dark mode class while keeping $:/theme pinned to tiddly-theme", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeDoc, iframeWin, user } = await wiki.open();

    const toDark = await iframeQueries.findByRole("button", { name: "Switch to dark" });
    await user.click(toDark);

    await waitFor(async () => {
      const theme = await twGetTiddler("$:/theme");
      expect(theme?.text).toBe("$:/themes/tiddly-theme");
    });
    await waitFor(() => {
      expect(iframeDoc.documentElement.classList.contains("dark")).toBe(true);
      expect(iframeWin.localStorage.getItem("tiddly-theme-enabled")).toBe("false");
    });
    await iframeQueries.findByRole("button", { name: "Switch to light" });

    await user.click(await iframeQueries.findByRole("button", { name: "Switch to light" }));
    await waitFor(async () => {
      const theme = await twGetTiddler("$:/theme");
      expect(theme?.text).toBe("$:/themes/tiddly-theme");
    });
    await waitFor(() => {
      expect(iframeDoc.documentElement.classList.contains("dark")).toBe(false);
      expect(iframeWin.localStorage.getItem("tiddly-theme-enabled")).toBe("true");
    });
    await iframeQueries.findByRole("button", { name: "Switch to dark" });

    emitEvent("toggle-theme", true);
    await waitFor(async () => {
      const theme = await twGetTiddler("$:/theme");
      expect(theme?.text).toBe("$:/themes/tiddly-theme");
    });
    await waitFor(() => {
      expect(localStorage.getItem("tiddly-theme-enabled")).toBe("true");
      expect(iframeDoc.documentElement.classList.contains("dark")).toBe(false);
    });

    emitEvent("toggle-theme", false);
    await waitFor(async () => {
      const theme = await twGetTiddler("$:/theme");
      expect(theme?.text).toBe("$:/themes/tiddly-theme");
    });
    await waitFor(() => {
      expect(localStorage.getItem("tiddly-theme-enabled")).toBe("false");
      expect(iframeDoc.documentElement.classList.contains("dark")).toBe(true);
    });
  }, 30000);
});
