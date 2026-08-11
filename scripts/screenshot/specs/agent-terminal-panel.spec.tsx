import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures the embedded AI agent terminal panel", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeQueries } = await wiki.open();
  // Wait for the real wiki to finish syncing so the shell chrome (including
  // AgentTerminalPanel, a sibling of the iframe in App.tsx) has settled.
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");

  const user = userEvent.setup();
  const shell = within(document.body);

  // AgentTerminalPanel is a sibling of the wiki <iframe> in App.tsx, so these captures
  // serialize the outer shell document while the iframe is still mounted. Its `src` is a
  // real file:// URL, and Chromium (used only to rasterize the static snapshot) would
  // otherwise re-boot TiddlyWiki fresh from that file with no mocked Tauri bridge
  // available, throwing a real script error unrelated to the panel under test. Blank it
  // so the rasterization pass only paints the already-settled DOM instead of re-running it.
  document.querySelectorAll("iframe").forEach((frame) => frame.removeAttribute("src"));

  const agentsButton = await shell.findByRole("button", { name: "Agents" });
  await captureDocument(document, {
    name: "agent-terminal-panel-01-closed",
    expectations: [
      "An 'Agents' button is visible pinned near the bottom-right corner of the window, over the wiki content.",
      "No terminal panel or tabs are visible yet.",
    ],
  });

  await user.click(agentsButton);
  await shell.findByText("+ Claude");
  await captureDocument(document, {
    name: "agent-terminal-panel-02-open-empty",
    expectations: [
      "A docked panel is open along the bottom of the window with a header row.",
      "The header shows three provider buttons labeled '+ Claude', '+ Codex', and '+ Cursor', plus a close (×) button.",
      "The panel body shows placeholder text inviting the user to start an agent, since no tab has been opened yet.",
    ],
  });

  // No real `claude`/`codex`/`cursor-agent` binary exists in this sandbox, so
  // terminal_spawn (real Rust dispatch via portable-pty) is expected to fail --
  // this exercises the panel's per-tab error state.
  await user.click(await shell.findByText("+ Claude"));
  await shell.findByText(/Failed to start claude/i);
  await captureDocument(document, {
    name: "agent-terminal-panel-03-spawn-error",
    expectations: [
      "A single 'claude' tab is now shown in the header, active/highlighted.",
      "The panel body shows an error message starting with 'Failed to start claude:' in place of a terminal.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
