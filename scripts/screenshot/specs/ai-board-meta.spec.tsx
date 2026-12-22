import { render, within } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { setCommandHandler } from "../../../tests/setup";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

type LiveWiki = {
  $tw: { wiki: { addTiddler(tiddler: unknown): void }; Tiddler: new (...parts: unknown[]) => unknown };
};

it("captures board cards with priority, labels and due dates, and the board filters", async () => {
  setCommandHandler("ai_provider_status", () => ({ available: true, version: "2.1.346 (Claude Code)", error: null }));
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");
  const { $tw } = iframeWin as unknown as LiveWiki;
  const card = (title: string, fields: Record<string, string>) =>
    $tw.wiki.addTiddler(new $tw.Tiddler({ title, tags: "$:/tags/AgentTask", text: `Brief for ${title}`, ...fields }));
  card("Fix login bug", {
    "agent-status": "needs-input",
    "agent-priority": "urgent",
    "agent-labels": "auth",
    "agent-due": "2020-03-01",
  });
  card("Write release notes", {
    "agent-status": "done",
    "agent-priority": "medium",
    "agent-labels": "release docs",
    "agent-due": "2031-06-30",
    "agent-result": "Drafted the notes.",
  });
  card("Survey plugins", { "agent-status": "needs-input", "agent-priority": "low", "agent-labels": "research" });

  await user.click(await iframeQueries.findByRole("button", { name: "Agent board" }));
  const column = (name: string) => within(iframeQueries.getByRole("region", { name }));
  await iframeQueries.findByRole("region", { name: "Needs input" }, { timeout: 10000 });
  await column("Needs input").findByText("Fix login bug");
  await captureDocument(iframeDoc, {
    name: "ai-board-meta-01-cards",
    expectations: [
      "Cards show priority badges (Urgent, Medium, Low), grey label badges and due dates; 'Fix login bug' reads 'Overdue 2020-03-01' in red.",
      "In Needs input, the Urgent 'Fix login bug' card sits above the Low 'Survey plugins' card.",
      "Above the columns, a 'Filter by label' input sits next to All / Urgent / High / Medium / Low switches with All active.",
    ],
  });

  await user.type(iframeQueries.getByPlaceholderText("Filter by label"), "rel");
  await column("Done").findByText("Write release notes");
  await captureDocument(iframeDoc, {
    name: "ai-board-meta-02-filtered",
    expectations: ["With 'rel' in the label filter, only the 'Write release notes' card remains; Needs input shows 0."],
  });
  wiki.disposeWikiShellIframe();
}, 90000);
