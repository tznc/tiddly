import { act, render, screen } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { approvePlugin, openDesktopPath, pluginBootState, pluginReview, twPutTiddler } from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures the safe mode banner after a plugin breaks boot", async () => {
  const wiki = new TestWiki();
  await openDesktopPath(wiki.rootPath);
  await twPutTiddler("$:/plugins/user/probe", {
    type: "application/json",
    "plugin-type": "plugin",
    name: "Probe",
    text: JSON.stringify({ tiddlers: {} }),
  });
  await approvePlugin("$:/plugins/user/probe", (await pluginReview("$:/plugins/user/probe")).hash);
  render(<App />);
  await wiki.open({ bootPlugins: (await pluginBootState()).approved });

  await act(async () => {
    const { contentWindow } = screen.getByLabelText<HTMLIFrameElement>("TiddlyWiki");
    const data = { type: "tiddly:boot-error", message: "boom" };
    window.dispatchEvent(new MessageEvent("message", { data, source: contentWindow }));
  });
  await screen.findByRole("button", { name: "Restart normally" });
  await captureDocument(document, {
    name: "plugin-safe-mode-01-banner",
    expectations: [
      "A full-width strip at the top says safe mode is on because an installed plugin stopped the wiki from starting.",
      "At the right end of the strip, 'Open plugin settings' is the filled button and 'Restart normally' the outlined one.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
