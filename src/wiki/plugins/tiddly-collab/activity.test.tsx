import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActivityFeed } from "./activity";
import { ShareButton } from "./share";

type BridgeHost = Omit<Window, "__TW_TAURI_BRIDGE__"> & { __TW_TAURI_BRIDGE__?: Record<string, unknown> };

const members = [
  { userId: "u-me", role: "owner", displayName: "Olive Owner", email: "olive@example.com", isMe: true },
  { userId: "u-gina", role: "editor", displayName: "Gina Google", email: "gina@example.com", isMe: false },
];
const entry = (id: number, title: string, author: string | null, changeType = "save") => ({
  id,
  title,
  changeType,
  snapshotAt: `2026121810${String(id).padStart(2, "0")}00000`,
  author,
});
const bridge = (activity: unknown[]) => {
  const b = {
    collab_members: vi.fn(async () => members),
    collab_wiki_invites: vi.fn(async () => []),
    history_recent_activity: vi.fn(async () => activity),
  };
  (window as BridgeHost).__TW_TAURI_BRIDGE__ = b;
  return b;
};

describe("ActivityFeed", () => {
  afterEach(cleanup);

  it("says who changed what, folding a run of saves into one row", async () => {
    const b = bridge([
      entry(9, "Plan", "u-gina"),
      entry(8, "Plan", "u-gina"),
      entry(7, "Plan", "u-gina"),
      entry(6, "Note", null),
      entry(5, "Old", "u-gina", "delete"),
      entry(4, "Note", "u-me"),
    ]);
    const onOpen = vi.fn();
    render(<ActivityFeed onOpen={onOpen} />);

    const rows = await screen.findAllByRole("listitem");
    expect(rows.map((row) => row.textContent?.replace(/·.*$/, "").trim())).toEqual([
      "Gina Google edited Plan",
      "You edited Note",
      "Gina Google deleted Old",
      "You edited Note",
    ]);
    expect(b.history_recent_activity).toHaveBeenCalledWith(200);

    await userEvent.setup().click(within(rows[0]).getByRole("button", { name: "Plan" }));
    expect(onOpen).toHaveBeenCalledWith("Plan");
    expect(within(rows[2]).queryByRole("button")).toBeNull();
  });

  it("says when nothing has changed yet", async () => {
    bridge([]);
    render(<ActivityFeed onOpen={() => {}} />);
    expect(await screen.findByText("No changes yet.")).toBeTruthy();
  });

  it("is a tab of the share dialog", async () => {
    bridge([entry(1, "Plan", "u-gina")]);
    const onOpen = vi.fn();
    render(<ShareButton onOpen={onOpen} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Share" }));
    await screen.findByText("Gina Google");
    await user.click(screen.getByRole("tab", { name: "Activity" }));
    await user.click(await screen.findByRole("button", { name: "Plan" }));
    expect(onOpen).toHaveBeenCalledWith("Plan");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
