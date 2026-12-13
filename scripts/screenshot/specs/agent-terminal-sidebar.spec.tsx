import { render } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures the Agents tab in the wiki's right sidebar", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");

  const agentsTab = await iframeQueries.findByText((_, element) => element?.tagName === "BUTTON" && !!element.textContent?.includes("Agents"));
  await captureDocument(iframeDoc, {
    name: "agent-terminal-sidebar-01-tab",
    expectations: [
      "The right-hand inspector panel shows three tabs: Info, Backlinks, and Agents.",
      "Info and Backlinks are visible but Agents is the only tab available to click, since no tiddler is focused.",
    ],
  });

  await user.click(agentsTab);
  await iframeQueries.findByText("+ Claude");
  await captureDocument(iframeDoc, {
    name: "agent-terminal-sidebar-02-agents-open",
    expectations: [
      "The Agents tab is now active/highlighted in the right sidebar's tab row.",
      "Below the tabs, provider buttons labeled '+ Claude', '+ Codex', and '+ Cursor' are visible.",
      "Placeholder text invites the user to start an agent, since no terminal session is open yet.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
