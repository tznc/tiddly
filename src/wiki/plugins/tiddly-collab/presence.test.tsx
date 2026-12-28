import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PeerAvatars, EditingNotice } from "./presence-ui";
import { getPeers, reportEditing, showPeers } from "./presence";

type BridgeHost = Omit<Window, "__TW_TAURI_BRIDGE__"> & { __TW_TAURI_BRIDGE__?: Record<string, unknown> };

const members = [
  { userId: "u-me", role: "owner", displayName: "Olive Owner", email: "olive@example.com", isMe: true },
  { userId: "u-gina", role: "editor", displayName: "Gina Google", email: "gina@example.com", isMe: false },
  { userId: "u-vic", role: "viewer", displayName: "vic@example.com", email: "vic@example.com", isMe: false },
];
const peer = (userId: string, editing: string | null, key = `k-${userId}`) => ({
  key,
  userId,
  deviceId: `d-${userId}`,
  state: JSON.stringify({ editing }),
});
const receive = (peers: unknown, source: Window | null = window.parent) =>
  act(async () => {
    window.dispatchEvent(new MessageEvent("message", { data: { type: "tiddly:presence-peers", peers }, source }));
  });

describe("reportEditing", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("posts the title of the tiddler whose editor has focus, and null once focus leaves", async () => {
    document.body.innerHTML = `
      <div class="tc-tiddler-frame" data-tiddler-title="Plan"><div contenteditable="true" aria-label="Plan body"></div></div>
      <div class="tc-tiddler-frame" data-tiddler-title="Draft of 'Notes'"><div contenteditable="true" aria-label="Notes body"></div></div>
      <button>Elsewhere</button>`;
    const post = vi.fn();
    const stop = reportEditing(document, post, (title) => (title === "Draft of 'Notes'" ? "Notes" : undefined));
    const user = userEvent.setup();

    await user.click(screen.getByLabelText("Plan body"));
    expect(post).toHaveBeenLastCalledWith({ type: "tiddly:presence-state", editing: "Plan" });
    await user.click(screen.getByLabelText("Notes body"));
    expect(post).toHaveBeenLastCalledWith({ type: "tiddly:presence-state", editing: "Notes" });
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    await vi.waitFor(() => expect(post).toHaveBeenLastCalledWith({ type: "tiddly:presence-state", editing: null }));

    const calls = post.mock.calls.length;
    stop();
    await user.click(screen.getByLabelText("Plan body"));
    expect(post.mock.calls.length).toBe(calls);
  });
});

describe("presence UI", () => {
  afterEach(async () => {
    await receive([]);
    cleanup();
  });

  it("asks the shell for the peers once it listens", async () => {
    const post = vi.spyOn(window.parent, "postMessage");
    const stop = showPeers(window);
    expect(post).toHaveBeenCalledWith({ type: "tiddly:presence-request" }, "*");
    post.mockRestore();
    stop();
  });

  it("names peers that arrive before the shell puts its bridge on the wiki frame", async () => {
    delete (window as BridgeHost).__TW_TAURI_BRIDGE__;
    vi.stubGlobal("parent", { __TW_TAURI_BRIDGE__: { collab_members: async () => members }, postMessage: () => {} });
    const stop = showPeers(window);
    render(<PeerAvatars />);
    await receive([peer("u-gina", null)], window);

    expect(await screen.findByRole("group", { name: "Also here: Gina Google" })).toBeTruthy();
    vi.unstubAllGlobals();
    stop();
  });

  it("shows who else is here, once per person, with their names", async () => {
    (window as BridgeHost).__TW_TAURI_BRIDGE__ = { collab_members: vi.fn(async () => members) };
    const stop = showPeers(window);
    render(<PeerAvatars />);
    await receive([peer("u-gina", "Plan"), peer("u-gina", null, "k-2"), peer("u-vic", null), { bogus: true }]);

    const group = await screen.findByRole("group", { name: "Also here: Gina Google, vic@example.com" });
    expect(group.textContent).toBe("GGV");
    stop();
  });

  it("ignores peers that a page inside the wiki makes up", async () => {
    (window as BridgeHost).__TW_TAURI_BRIDGE__ = { collab_members: vi.fn(async () => members) };
    const stop = showPeers(window);
    await receive([]);
    await receive([peer("u-gina", "Plan")], document.body.appendChild(document.createElement("iframe")).contentWindow);
    expect(getPeers()).toEqual([]);
    await receive([peer("u-gina", "Plan")]);
    expect(getPeers()).toEqual([{ userId: "u-gina", editing: "Plan" }]);
    stop();
  });

  it("says who is editing a tiddler, including this account on another device", async () => {
    (window as BridgeHost).__TW_TAURI_BRIDGE__ = { collab_members: vi.fn(async () => members) };
    const stop = showPeers(window);
    render(
      <>
        <EditingNotice title="Plan" />
        <EditingNotice title="Other" />
      </>,
    );
    await receive([peer("u-gina", "Plan"), peer("u-me", "Plan"), peer("u-vic", "Elsewhere")]);

    expect((await screen.findByRole("status")).textContent).toBe(
      "Gina Google and you on another device are editing this. Changes merge, but you may overwrite each other's wording.",
    );
    expect(screen.getAllByRole("status")).toHaveLength(1);

    await receive([]);
    expect(screen.queryByRole("status")).toBeNull();
    stop();
  });
});
