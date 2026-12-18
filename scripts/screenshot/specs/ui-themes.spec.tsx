import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import App from "../../../src/App";
import { openDesktopPath, twPutTiddler } from "../../../src/lib/api";
import { THEME_CONFIG_TITLE } from "../../../src/themes/first-party";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const cases = [
  {
    slug: "nord",
    mode: "light",
    look: "cool blue-grey ground with dark slate text and a steel-blue accent",
  },
  {
    slug: "solarized",
    mode: "light",
    look: "warm cream ground with dark teal text",
  },
  {
    slug: "mono",
    mode: "light",
    look: "pure white ground, black text, and a monospace face for all text",
  },
  {
    slug: "sepia",
    mode: "light",
    look: "warm tan paper ground, dark brown text in a serif face",
  },
  {
    slug: "nord",
    mode: "dark",
    look: "dark slate ground with light text and a pale frost-blue accent",
  },
] as const;

afterEach(() => {
  cleanup();
});

for (const { slug, mode, look } of cases) {
  it(`captures the ${slug} theme in ${mode} mode`, async () => {
    render(<App />);
    const wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await twPutTiddler(THEME_CONFIG_TITLE, { text: slug });
    const { iframeDoc, iframeQueries, user } = await wiki.open();

    await iframeQueries.findByText("Trees", { selector: "button *" });
    const wantDark = mode === "dark";
    if (iframeDoc.documentElement.classList.contains("dark") !== wantDark) {
      await user.click(
        await iframeQueries.findByLabelText(
          wantDark ? "Switch to dark" : "Switch to light",
        ),
      );
      await waitFor(() =>
        expect(iframeDoc.documentElement.dataset.theme).toBe(mode),
      );
    }
    await waitFor(() =>
      expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBe(slug),
    );
    await captureDocument(iframeDoc, {
      name: `ui-themes-${slug}-${mode}`,
      expectations: [
        `The whole wiki (sidebar, header, tiddler card) uses the ${slug} palette: ${look}.`,
        "Body text, sidebar labels and muted text are all clearly legible against their backgrounds.",
      ],
    });
    wiki.disposeWikiShellIframe();
  }, 60000);
}
