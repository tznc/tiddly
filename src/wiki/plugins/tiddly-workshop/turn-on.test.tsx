import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Draft, newDraft } from "./drafts";
import { buildWorkshopPack } from "./pack";
import { TurnOn } from "./turn-on";

const draft: Draft = newDraft({ allTitles: () => [], getTiddler: () => undefined }, "Reading list");

const setup = (props: Partial<Parameters<typeof TurnOn>[0]> = {}) => {
  const turnOn = vi.fn(async () => {});
  render(<TurnOn draft={draft} status={() => "draft"} ready turnOn={turnOn} {...props} />);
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

  it("cannot turn on a plugin that does not run, and says why", () => {
    setup({ ready: false, reason: "It has a loop that does not end." });
    expect(screen.getByRole("button", { name: "Turn on" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("It has a loop that does not end.")).toBeTruthy();
  });

  it("drops the error of the last try once the draft changes", async () => {
    const turnOn = () => Promise.reject(new Error("Disk full"));
    const view = render(<TurnOn draft={draft} status={() => "draft"} ready turnOn={turnOn} />);
    await act(() => userEvent.click(screen.getByRole("button", { name: "Turn on" })));
    expect(screen.getByRole("alert")).toBeTruthy();
    view.rerender(<TurnOn draft={{ ...draft }} status={() => "draft"} ready turnOn={turnOn} />);
    expect(screen.queryByRole("alert")).toBeNull();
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
