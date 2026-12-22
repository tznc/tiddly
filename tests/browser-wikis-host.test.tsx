import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BrowserWikisHost } from "../src/web/BrowserWikisHost";
import { addBrowserWiki, browserWikis } from "../src/web/browser-wikis";

const ID = "6f1c2a8e-9b3d-4c5e-8f7a-1b2c3d4e5f60";

const fakeFrame = () => {
  const postMessage = vi.fn();
  return { postMessage, ref: { current: { contentWindow: { postMessage } } as unknown as HTMLIFrameElement } };
};

const fromShell = (data: unknown) =>
  act(async () => {
    window.dispatchEvent(new MessageEvent("message", { data }));
  });

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("BrowserWikisHost", () => {
  it("sends the browser's wikis to the shell when it asks", async () => {
    const frame = fakeFrame();
    render(<BrowserWikisHost frame={frame.ref} activeId="unsaved" go={vi.fn()} />);
    await fromShell({ type: "tiddly:request-wikis" });
    expect(frame.postMessage).toHaveBeenLastCalledWith(
      { type: "tiddly:wiki-list", activeId: "unsaved", wikis: [{ id: "unsaved", name: "Unsaved wiki" }] },
      "*",
    );
  });

  it("makes a named browser wiki from New wiki… and opens it", async () => {
    const go = vi.fn();
    vi.spyOn(crypto, "randomUUID").mockReturnValue(ID);
    render(<BrowserWikisHost frame={fakeFrame().ref} activeId="unsaved" go={go} />);
    await fromShell({ type: "tiddly:new-wiki" });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Name"), "Recipes");
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(browserWikis(localStorage)).toContainEqual({ id: `local-${ID}`, name: "Recipes" });
    expect(go).toHaveBeenCalledWith(`/app/?wiki=local-${ID}`);
  });

  it("opens another browser wiki the shell picks", async () => {
    const go = vi.fn();
    addBrowserWiki(localStorage, "Recipes", ID);
    render(<BrowserWikisHost frame={fakeFrame().ref} activeId="unsaved" go={go} />);
    await fromShell({ type: "tiddly:open-wiki", id: `local-${ID}` });
    await waitFor(() => expect(go).toHaveBeenCalledWith(`/app/?wiki=local-${ID}`));
    await fromShell({ type: "tiddly:open-wiki", id: "https://evil.example" });
    await fromShell({ type: "tiddly:open-wiki", id: "local-not-on-the-list" });
    expect(go).toHaveBeenCalledTimes(1);
  });
});
