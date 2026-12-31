// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Toaster } from "../src/components/sonner";
import { bridge } from "../src/wiki/bridge";

const TITLE = "Your last changes are not saved";
const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const report = (...failed: [string, string][]) => act(() => bridge.report_unsaved(failed));
const shown = (count: number) => waitFor(() => expect(screen.queryAllByText(TITLE)).toHaveLength(count));
/** Long enough for a notice that is on its way out to go. */
const stays = async (count: number) => {
  await wait(600);
  await shown(count);
};

describe("the notice that changes are not saved", () => {
  beforeEach(() => {
    render(<Toaster />);
    report();
  });
  afterEach(cleanup);

  it("stays when the next note fails while it is on its way out", async () => {
    report(["A", "disk full"]);
    await shown(1);
    report();
    await waitFor(() => expect(document.querySelector("[data-sonner-toast][data-removed=true]")).not.toBeNull());
    report(["B", "disk full"]);
    await stays(1);
    report(["B", "disk full"]);
    await stays(1);
    report();
    await shown(0);
  });

  it("shows for another note that fails just as the user closes it", async () => {
    const close = async () => fireEvent.click(await screen.findByRole("button", { name: "Close toast" }));
    report(["A", "disk full"]);
    await close();
    report(["B", "disk full"]);
    await stays(1);
    await close();
    await shown(0);
    report(["B", "disk full"]);
    await stays(0);
  });
});
