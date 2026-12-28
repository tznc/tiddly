import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "../src/App";
import { AiSettings } from "../src/AiSettings";
import { bridge } from "../src/wiki/bridge";
import { TestWiki } from "./test-utils";

type BootedTw = {
  wiki: {
    addTiddler: (fields: Record<string, string>) => void;
    getTiddler: (title: string) => { fields: Record<string, unknown> } | undefined;
  };
};

/* tiddly.app has no coding agent and refuses every AI command. */
describe("AI Agents on the web", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    vi.unstubAllEnvs();
  });

  it("asks for the desktop app in the dock, and leaves task cards alone", async () => {
    const has_ai = bridge.has_ai;
    bridge.has_ai = false;
    try {
      render(<App />);
      wiki = new TestWiki();
      const { iframeWin, iframeQueries } = await wiki.open();
      await iframeQueries.findByText("AI Agents needs the desktop app");
      expect(iframeQueries.queryByRole("button", { name: /^(AI Agents|Expand agents)/ })).toBeNull();
      const tw = (iframeWin as unknown as { $tw: BootedTw }).$tw;
      tw.wiki.addTiddler({ title: "Tidy up", tags: "$:/tags/AgentTask", "agent-status": "todo" });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(tw.wiki.getTiddler("Tidy up")?.fields["agent-status"]).toBe("todo");
    } finally {
      bridge.has_ai = has_ai;
    }
  });

  it("has no agent host in the web build", async () => {
    vi.stubEnv("MODE", "web");
    vi.resetModules();
    const web = await import("../src/wiki/bridge");
    expect(web.bridge.has_ai).toBe(false);
  });

  it("shows no controls in Settings", () => {
    vi.stubEnv("MODE", "web");
    const view = render(<AiSettings />);
    expect(view.container.textContent).toBe("AI Agents needs the desktop app");
    expect(view.queryByRole("button")).toBeNull();
  });
});
