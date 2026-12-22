import { render } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { twPutTiddler } from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const viewport = { width: 390, height: 844 };

it("captures the phone shell: note, sidebar drawer, More menu and details sheet", async () => {
  render(<App />);
  const wiki = new TestWiki();
  await twPutTiddler("Garden plan", { text: "Tomatoes go beside the pond.", tags: "area/garden" });
  const { iframeDoc, iframeQueries, user } = await wiki.open({ phone: true });

  await iframeQueries.findByTitle("More actions", { selector: "button" });
  await captureDocument(iframeDoc, {
    name: "phone-shell-01-note",
    viewport,
    expectations: [
      "The GettingStarted tiddler fills the width; no sidebar or inspector is in the page.",
      "A menu button is at the left end of the header.",
    ],
  });

  await user.click(iframeQueries.getByRole("button", { name: "Open sidebar" }));
  await iframeQueries.findByRole("dialog", { name: "Sidebar" });
  await captureDocument(iframeDoc, {
    name: "phone-shell-02-drawer",
    viewport,
    expectations: ["The sidebar covers the left three quarters of the screen, with Settings at its foot."],
  });
  await user.keyboard("{Escape}");

  await user.click(await iframeQueries.findByTitle("More actions", { selector: "button" }));
  await iframeQueries.findByRole("button", { name: "Details" });
  await captureDocument(iframeDoc, {
    name: "phone-shell-03-more-menu",
    viewport,
    expectations: ["The More menu is an opaque list with a label beside each icon, and includes Details."],
  });

  await user.click(iframeQueries.getByRole("button", { name: "Details" }));
  await iframeQueries.findByRole("dialog", { name: "Details" });
  await captureDocument(iframeDoc, {
    name: "phone-shell-04-details",
    viewport,
    expectations: ["A sheet at the bottom of the screen lists the tiddler's properties and tags."],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
