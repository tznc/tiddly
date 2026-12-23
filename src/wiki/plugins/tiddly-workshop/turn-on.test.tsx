import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Draft, newDraft } from "./drafts";
import { buildWorkshopPack } from "./pack";
import { TurnOn } from "./turn-on";

const draft: Draft = newDraft({ allTitles: () => [], getTiddler: () => undefined }, "Reading list");

const setup = (props: Partial<Parameters<typeof TurnOn>[0]> = {}) => {
  const turnOn = vi.fn(async () => {});
  render(<TurnOn draft={draft} status={() => "draft"} canTurnOn working turnOn={turnOn} {...props} />);
  return { turnOn: props.turnOn ?? turnOn, user: userEvent.setup() };
};

describe("TurnOn", () => {
  afterEach(cleanup);

  it("hands the current draft over for review", async () => {
    const { turnOn, user } = setup();
    await user.click(screen.getByRole("button", { name: "Turn on" }));
    expect(turnOn).toHaveBeenCalledWith(draft);
  });

  it("offers an update once the code differs from what is installed", () => {
    setup({ status: () => "edited" });
    expect(screen.getByRole("button", { name: "Update" })).toBeTruthy();
  });

  it("says that the plugin is on, and has nothing to press", () => {
    setup({ status: () => "on" });
    expect(screen.getByText("On")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("only saves the plugin where plugins cannot be turned on", async () => {
    const { turnOn, user } = setup({ canTurnOn: false });
    await user.click(screen.getByRole("button", { name: "Save plugin" }));
    expect(turnOn).toHaveBeenCalledWith(draft);
  });

  it.each(["review", "off"] as const)("says that a saved plugin is off there, and has nothing to press: %s", (now) => {
    setup({ canTurnOn: false, status: () => now });
    expect(screen.getByText("Saved, off")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("cannot turn on code that does not compile", () => {
    setup({ working: false });
    expect(screen.getByRole("button", { name: "Turn on" }).hasAttribute("disabled")).toBe(true);
  });

  it("shows why saving failed", async () => {
    const { user } = setup({ turnOn: () => Promise.reject(new Error("Disk full")) });
    await act(() => user.click(screen.getByRole("button", { name: "Turn on" })));
    expect(screen.getByRole("alert").textContent).toBe("Disk full");
  });

  it("builds on the installed pack, so its version goes up", () => {
    const first = buildWorkshopPack(draft);
    expect(buildWorkshopPack({ ...draft, source: `${draft.source}\n` }, first).version).not.toBe(first.version);
  });
});
