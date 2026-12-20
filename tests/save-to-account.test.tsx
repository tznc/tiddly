import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SaveToAccountBanner } from "../src/sync/SaveToAccountBanner";

afterEach(cleanup);

describe("SaveToAccountBanner", () => {
  it("offers to save a wiki that only lives in this browser", async () => {
    const onSave = vi.fn();
    render(<SaveToAccountBanner linkedWikiId={null} onSave={onSave} />);
    expect(screen.getByRole("status").textContent).toContain("This wiki is saved in this browser only.");
    await userEvent.setup().click(screen.getByRole("button", { name: "Save to account" }));
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("is hidden once the wiki syncs to an account", () => {
    render(<SaveToAccountBanner linkedWikiId="w-1" onSave={vi.fn()} />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("asks to sign in to open an account wiki", async () => {
    const onSave = vi.fn();
    render(<SaveToAccountBanner linkedWikiId={null} accountWiki onSave={onSave} />);
    expect(screen.getByRole("status").textContent).toContain("Connect this browser to your account to open this wiki.");
    await userEvent.setup().click(screen.getByRole("button", { name: "Connect" }));
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("is hidden until the sync status is known", () => {
    render(<SaveToAccountBanner linkedWikiId={undefined} onSave={vi.fn()} />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
