import { invoke } from "@tauri-apps/api/core";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openDesktopPath, pluginBootState, twPutTiddler } from "../src/lib/api";
import PluginReviewDialog from "../src/PluginReviewDialog";
import { TestWiki } from "./test-utils";

const PACK = "$:/plugins/user/probe";
const ADDED = `${PACK}/added.js`;

const save = (modules: string[]) =>
  twPutTiddler(PACK, {
    type: "application/json",
    "plugin-type": "plugin",
    name: "Probe",
    text: JSON.stringify({
      tiddlers: Object.fromEntries(
        modules.map((title) => [title, { type: "application/javascript", "module-type": "startup", text: "" }]),
      ),
    }),
  });

/* Approving a plugin approves the content the review shows, never a version saved behind it. */
describe("plugin review", () => {
  beforeEach(async () => {
    await openDesktopPath(new TestWiki().rootPath);
    await save([`${PACK}/probe.js`]);
  });

  const openReview = async () => {
    const onApproved = vi.fn();
    render(<PluginReviewDialog title={PACK} onClose={() => {}} onApproved={onApproved} />);
    const review = await screen.findByRole("alertdialog", { name: "Review Probe" });
    await within(review).findByText(`${PACK}/probe.js`);
    const approve = within(review).getByRole("button", { name: "Approve and reload" }) as HTMLButtonElement;
    const scanned = () => waitFor(() => expect(approve.disabled).toBe(false));
    await scanned();
    return { onApproved, review, approve, scanned };
  };

  it("refuses a version saved while the review was open and shows it for a new review", async () => {
    const user = userEvent.setup();
    const { onApproved, review, approve, scanned } = await openReview();
    await save([`${PACK}/probe.js`, ADDED]);

    await user.click(approve);

    const refusal = await within(review).findByRole("alert");
    expect(refusal.textContent).toMatch(/changed .* was not approved/);
    expect(refusal.nextElementSibling?.contains(approve)).toBe(true);
    expect(within(review).getByText(ADDED)).toBeTruthy();
    expect(onApproved).not.toHaveBeenCalled();
    expect((await pluginBootState()).pending).toEqual([PACK]);

    await scanned();
    await user.click(approve);

    await waitFor(() => expect(onApproved).toHaveBeenCalled());
    expect((await pluginBootState()).pending).toEqual([]);
  });

  it("does not take the second click of a double-click as approval of the new version", async () => {
    const { onApproved, review, approve } = await openReview();
    await save([`${PACK}/probe.js`, ADDED]);

    await userEvent.setup({ delay: 50 }).dblClick(approve);

    expect(await within(review).findByText(ADDED)).toBeTruthy();
    expect(onApproved).not.toHaveBeenCalled();
    expect((await pluginBootState()).pending).toEqual([PACK]);
  });

  it("refuses an approval that does not name the reviewed content", async () => {
    await expect(invoke("approve_plugin", { title: PACK })).rejects.toBeTruthy();
    expect((await pluginBootState()).pending).toEqual([PACK]);
  });
});
