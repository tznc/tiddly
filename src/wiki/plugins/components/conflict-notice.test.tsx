import { act, cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { ORG_CONFLICT_EVENT } from "../lib/org-conflict";
import { installConflictNotice } from "./conflict-notice";

const conflict = (title: string) => ({ title, file: `${title}.conflict-1.org`, text: `* my ${title} line\n` });

const report = (title: string) =>
  act(async () => {
    window.dispatchEvent(new CustomEvent(ORG_CONFLICT_EVENT, { detail: conflict(title) }));
  });

describe("conflict notice", () => {
  beforeAll(installConflictNotice);
  afterEach(cleanup);

  it("names the note and the copy, opens the copy, and shows the next one after it", async () => {
    await report("Shared");
    await report("Trip");
    const notice = screen.getByRole("alertdialog", { name: "“Shared” was changed outside Tiddly" });
    expect(notice.textContent).toContain("Shared.conflict-1.org");
    expect(screen.queryByRole("textbox")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Open copy" }));
    const copy = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Your copy" });
    expect(copy.value).toBe("* my Shared line\n");
    expect(copy.readOnly).toBe(true);

    await userEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    expect(screen.getByRole("alertdialog", { name: "“Trip” was changed outside Tiddly" })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
