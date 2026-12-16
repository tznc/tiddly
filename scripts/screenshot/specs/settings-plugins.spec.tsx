import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { listPlugins } from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures turning a plugin off from the Settings dialog", async () => {
  const shellUser = userEvent.setup();
  render(<App />);
  const wiki = new TestWiki();
  const first = await wiki.open();

  await first.iframeQueries.findByLabelText("Graph view");
  await first.user.click(await first.iframeQueries.findByText("Settings", { selector: "button *" }));
  const dialog = await screen.findByRole("dialog", { name: "Settings" });
  const graph = await within(dialog).findByRole("switch", { name: "Graph" });
  expect(graph.getAttribute("aria-checked")).toBe("true");
  await captureDocument(document, {
    name: "settings-plugins-01-dialog-open",
    expectations: [
      "A 'Settings' dialog lists built-in plugins, each with a name, a one-line description and a switch.",
      "Every switch is on; the Home and Editor switches look disabled and their descriptions end with 'Required.'",
      "An 'Advanced settings' button sits at the bottom of the dialog.",
    ],
  });

  await shellUser.click(graph);
  await waitFor(() => expect(graph.getAttribute("aria-checked")).toBe("false"));
  expect((await listPlugins()).disabled).toEqual(["$:/plugins/tiddly-graph"]);
  await captureDocument(document, {
    name: "settings-plugins-02-graph-off",
    expectations: ["The Graph switch is off while every other optional plugin switch stays on."],
  });

  await shellUser.keyboard("{Escape}");
  const src = screen.getByTitle("TiddlyWiki").getAttribute("src") ?? "";
  const second = await wiki.open({ search: src.slice(src.indexOf("?")) });
  await second.iframeQueries.findByText("Trees", { selector: "button *" });
  expect(second.iframeQueries.queryByLabelText("Graph view")).toBeNull();
  await captureDocument(second.iframeDoc, {
    name: "settings-plugins-03-wiki-without-graph",
    expectations: [
      "The reloaded wiki's header has no 'Graph' button.",
      "The sidebar still shows its other entries (Inbox, All, Calendar, Trees, Workflows, Trash, Settings).",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 90000);
