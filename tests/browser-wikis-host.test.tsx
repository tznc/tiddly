import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { webDeleteWiki, account } = vi.hoisted(() => ({
  webDeleteWiki: vi.fn(async () => {}),
  account: { signedIn: false, rpc: vi.fn() },
}));
vi.mock("../src/lib/api", () => ({ webDeleteWiki }));
vi.mock("../src/sync/auth", () => ({ supabase: { rpc: account.rpc } }));
vi.mock("../src/sync/SyncProvider", () => ({
  useSync: () => ({ state: { status: { signedIn: account.signedIn } } }),
}));
vi.mock("../src/web/wiki-storage", () => ({ idbStorage: { get: async () => undefined } }));

import { BrowserWikisHost } from "../src/web/BrowserWikisHost";
import { addBrowserWiki, browserWikis } from "../src/web/browser-wikis";

const ID = "6f1c2a8e-9b3d-4c5e-8f7a-1b2c3d4e5f60";

const fakeFrame = () => {
  const postMessage = vi.fn();
  return { postMessage, ref: { current: { contentWindow: { postMessage } } as unknown as HTMLIFrameElement } };
};

const fromShell = (data: unknown) =>
  act(async () => {
    window.dispatchEvent(new MessageEvent("message", { data, source: window }));
  });

beforeEach(() => {
  localStorage.clear();
  webDeleteWiki.mockClear();
  account.signedIn = false;
  account.rpc.mockReset().mockResolvedValue({
    data: [{ wiki_id: ID, slug: "garden", name: "Garden", owner_username: "ada" }],
    error: null,
  });
});
afterEach(cleanup);

describe("BrowserWikisHost", () => {
  it("sends the browser's wikis to the shell when it asks", async () => {
    const frame = fakeFrame();
    render(<BrowserWikisHost frame={frame.ref} activeId="unsaved" go={vi.fn()} />);
    await fromShell({ type: "tiddly:request-wikis" });
    await waitFor(() =>
      expect(frame.postMessage).toHaveBeenLastCalledWith(
        { type: "tiddly:wiki-list", activeId: "unsaved", wikis: [{ id: "unsaved", name: "Unsaved wiki" }] },
        "*",
      ),
    );
  });

  it("makes a named browser wiki from New wiki… and opens it", async () => {
    const go = vi.fn();
    vi.spyOn(crypto, "randomUUID").mockReturnValue(ID);
    render(<BrowserWikisHost frame={fakeFrame().ref} activeId="unsaved" go={go} />);
    await fromShell({ type: "tiddly:new-wiki" });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Name"), "Recipes");
    await user.click(screen.getByRole("button", { name: "Create wiki" }));
    expect(browserWikis(localStorage)).toContainEqual({ id: `local-${ID}`, name: "Recipes" });
    expect(go).toHaveBeenCalledWith(`/?wiki=local-${ID}`);
  });

  it("asks for a name that no other wiki here has", async () => {
    addBrowserWiki(localStorage, "Recipes", ID);
    render(<BrowserWikisHost frame={fakeFrame().ref} activeId="unsaved" go={vi.fn()} />);
    await fromShell({ type: "tiddly:new-wiki" });
    const user = userEvent.setup();
    const create = await screen.findByRole("button", { name: "Create wiki" });
    expect(create).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText("Name"), " recipes");
    expect(screen.getByRole("alert").textContent).toBe("You already have a wiki with this name.");
    expect(create).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText("Name"), " 2");
    expect(create).toHaveProperty("disabled", false);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(browserWikis(localStorage)).toHaveLength(2);
  });

  it("follows the open wiki's title, but never lists an account wiki", async () => {
    const id = addBrowserWiki(localStorage, "Recipes", ID);
    const view = render(<BrowserWikisHost frame={fakeFrame().ref} activeId={id} go={vi.fn()} />);
    await fromShell({ type: "tiddly:wiki-title", title: "Trips" });
    expect(browserWikis(localStorage)).toContainEqual({ id, name: "Trips" });
    view.rerender(<BrowserWikisHost frame={fakeFrame().ref} activeId={ID} go={vi.fn()} />);
    await fromShell({ type: "tiddly:wiki-title", title: "Account wiki" });
    expect(browserWikis(localStorage)).toHaveLength(2);
  });

  it("saves the last changes before it opens another wiki, and stays when that fails", async () => {
    const go = vi.fn();
    const frame = fakeFrame();
    const leave = vi.fn(async (change: () => Promise<unknown>) => change());
    Object.assign(frame.ref.current.contentWindow as Window, { __TIDDLY_LEAVE_WIKI__: leave });
    const id = addBrowserWiki(localStorage, "Recipes", ID);
    render(<BrowserWikisHost frame={frame.ref} activeId="unsaved" go={go} />);
    leave.mockRejectedValueOnce(new Error("Your last changes are not saved, so this wiki stays open."));
    await fromShell({ type: "tiddly:open-wiki", id });
    expect(leave).toHaveBeenCalledOnce();
    expect(go).not.toHaveBeenCalled();
    await fromShell({ type: "tiddly:open-wiki", id });
    expect(go).toHaveBeenCalledWith(`/?wiki=${id}`);

    leave.mockRejectedValueOnce(new Error("Your last changes are not saved, so this wiki stays open."));
    await fromShell({ type: "tiddly:new-wiki" });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Name"), "Trips");
    await user.click(screen.getByRole("button", { name: "Create wiki" }));
    expect(go).toHaveBeenCalledTimes(1);
    expect(browserWikis(localStorage)).toHaveLength(2);
  });

  it("opens another browser wiki the shell picks", async () => {
    const go = vi.fn();
    addBrowserWiki(localStorage, "Recipes", ID);
    render(<BrowserWikisHost frame={fakeFrame().ref} activeId="unsaved" go={go} />);
    await fromShell({ type: "tiddly:open-wiki", id: `local-${ID}` });
    await waitFor(() => expect(go).toHaveBeenCalledWith(`/?wiki=local-${ID}`));
    await fromShell({ type: "tiddly:open-wiki", id: "https://evil.example" });
    await fromShell({ type: "tiddly:open-wiki", id: "local-not-on-the-list" });
    expect(go).toHaveBeenCalledTimes(1);
  });

  describe("the account's wikis", () => {
    const unsaved = { id: "unsaved", name: "Unsaved wiki" };
    const list = (...wikis: object[]) => [{ type: "tiddly:wiki-list", activeId: "unsaved", wikis }, "*"];

    it("lists them after this browser's while signed in, and opens one", async () => {
      const go = vi.fn();
      const frame = fakeFrame();
      const view = render(<BrowserWikisHost frame={frame.ref} activeId="unsaved" go={go} />);
      await fromShell({ type: "tiddly:open-wiki", id: ID });
      expect(account.rpc).not.toHaveBeenCalled();
      expect(go).not.toHaveBeenCalled();

      account.signedIn = true;
      view.rerender(<BrowserWikisHost frame={frame.ref} activeId="unsaved" go={go} />);
      const garden = { id: ID, name: "Garden", account: true };
      await waitFor(() => expect(frame.postMessage).toHaveBeenLastCalledWith(...list(unsaved, garden)));
      await fromShell({ type: "tiddly:open-wiki", id: ID });
      expect(go).toHaveBeenCalledWith("/?wiki=ada/garden");

      account.signedIn = false;
      view.rerender(<BrowserWikisHost frame={frame.ref} activeId="unsaved" go={go} />);
      await waitFor(() => expect(frame.postMessage).toHaveBeenLastCalledWith(...list(unsaved)));
    });

    it("still lists this browser's wikis when the account cannot be reached", async () => {
      vi.spyOn(console, "error").mockImplementationOnce(() => {});
      account.signedIn = true;
      account.rpc.mockResolvedValue({ data: null, error: new Error("offline") });
      const frame = fakeFrame();
      render(<BrowserWikisHost frame={frame.ref} activeId="unsaved" go={vi.fn()} />);
      await fromShell({ type: "tiddly:request-wikis" });
      await waitFor(() => expect(frame.postMessage).toHaveBeenLastCalledWith(...list(unsaved)));
    });
  });

  describe("Delete wiki…", () => {
    const ask = async (go = vi.fn()) => {
      const id = addBrowserWiki(localStorage, "Recipes", ID);
      const trips = addBrowserWiki(localStorage, "Trips", ID.replace("6f", "7a"));
      render(<BrowserWikisHost frame={fakeFrame().ref} activeId={id} go={go} />);
      await fromShell({ type: "tiddly:delete-wiki" });
      return { id, trips, go, user: userEvent.setup() };
    };

    it("names the wiki, and leaves it alone on Cancel", async () => {
      const { user, go } = await ask();
      expect(await screen.findByRole("alertdialog", { name: "Delete “Recipes”?" })).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(webDeleteWiki).not.toHaveBeenCalled();
      expect(go).not.toHaveBeenCalled();
      expect(browserWikis(localStorage)).toHaveLength(3);
    });

    it("deletes the open wiki, then opens another in its place", async () => {
      const { user, go, id, trips } = await ask();
      await user.click(await screen.findByRole("button", { name: "Delete wiki" }));
      await waitFor(() => expect(go).toHaveBeenCalledWith(`/?wiki=${trips}`, true));
      expect(webDeleteWiki).toHaveBeenCalledOnce();
      expect(browserWikis(localStorage).map((w) => w.id)).not.toContain(id);
    });

    it("keeps the wiki on the list and says so when it could not be deleted", async () => {
      webDeleteWiki.mockRejectedValueOnce(new Error("InvalidStateError"));
      const { user, go } = await ask();
      await user.click(await screen.findByRole("button", { name: "Delete wiki" }));
      expect((await screen.findByRole("alert")).textContent).toBe("The wiki could not be deleted. Try again.");
      expect(go).not.toHaveBeenCalled();
      expect(browserWikis(localStorage)).toHaveLength(3);
    });

    it("does not offer to delete an account wiki", async () => {
      render(<BrowserWikisHost frame={fakeFrame().ref} activeId={ID} go={vi.fn()} />);
      await fromShell({ type: "tiddly:delete-wiki" });
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
  });
});
