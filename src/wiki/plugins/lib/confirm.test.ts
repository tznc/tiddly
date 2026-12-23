import { expect, it } from "vitest";

import { confirmInWiki } from "./confirm";

it("answers no when nothing draws the dialog, so nothing is deleted", async () => {
  await expect(confirmInWiki({ title: "Delete it?", text: "It is gone.", action: "Delete" })).resolves.toBe(false);
});
