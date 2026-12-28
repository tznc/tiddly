import { afterEach, describe, expect, it } from "vitest";

import {
  historyGetVersion,
  historyListVersions,
  historyRestoreVersion,
  setWorkflowsEnabled,
  openDesktopPath,
  twDeleteTiddler,
  twGetTiddler,
  twPutTiddler,
  workflowHistory,
} from "../src/lib/api";
import { TestWiki } from "./test-utils";

describe("version history", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("snapshots every save, newest first, and lets a save be restored", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);

    await twPutTiddler("Note", { text: "one" });
    await twPutTiddler("Note", { text: "two" });
    await twPutTiddler("Note", { text: "three" });

    const versions = await historyListVersions("Note");
    expect(versions.length).toBeGreaterThanOrEqual(3);
    expect(versions.every((version) => version.changeType === "save")).toBe(true);
    for (let i = 1; i < versions.length; i += 1) {
      expect(versions[i - 1].id).toBeGreaterThan(versions[i].id);
    }

    const secondNewest = versions[1];
    const versionFields = await historyGetVersion("Note", secondNewest.id);
    expect(versionFields.text).toBe("two");

    await historyRestoreVersion("Note", secondNewest.id);
    const restored = await twGetTiddler("Note");
    expect(restored.text).toBe("two");

    const versionsAfterRestore = await historyListVersions("Note");
    expect(versionsAfterRestore.length).toBe(versions.length + 1);
  });

  it("restores an older text of a tree card without moving the card", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    const at = (parent: string, order: string) => ({ "tree-root": "Trip", "tree-parent": parent, "tree-order": order });

    await twPutTiddler("Card", { text: "old", ...at("Trip", "1000") });
    await twPutTiddler("Card", { text: "new", ...at("Hotel", "3000") });

    const oldest = (await historyListVersions("Card")).at(-1)!;
    await historyRestoreVersion("Card", oldest.id);

    expect(await twGetTiddler("Card")).toMatchObject({ text: "old", ...at("Hotel", "3000") });
  });

  it("snapshots a delete so the pre-delete fields can be recovered", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);

    await twPutTiddler("Gone", { text: "still here" });
    await twDeleteTiddler("Gone");

    const versions = await historyListVersions("Gone");
    expect(versions[0].changeType).toBe("delete");

    const deletedFields = await historyGetVersion("Gone", versions[0].id);
    expect(deletedFields.text).toBe("still here");

    await historyRestoreVersion("Gone", versions[0].id);
    const resurrected = await twGetTiddler("Gone");
    expect(resurrected.text).toBe("still here");
  });

  it("runs the on-save workflows of a restored note once, as for any save", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await setWorkflowsEnabled(true);
    await twPutTiddler("Note", { text: "one" });
    const [first] = await historyListVersions("Note");
    await twPutTiddler("Flow", {
      tags: "$:/tags/Workflow",
      type: "application/json",
      "workflow-enabled": "yes",
      "workflow-trigger": "onSave",
      "workflow-onsave-filter": "Note",
      text: JSON.stringify({ actions: [{ type: "createTiddler", title: "Made", text: "" }] }),
    });

    await historyRestoreVersion("Note", first.id);

    expect(await workflowHistory("Flow")).toHaveLength(1);
    await setWorkflowsEnabled(false);
  });

  it("scopes history per wiki root", async () => {
    const wikiA = new TestWiki();
    const wikiB = new TestWiki();
    await openDesktopPath(wikiA.rootPath);
    await twPutTiddler("Shared", { text: "from A" });

    await openDesktopPath(wikiB.rootPath);
    const versionsInB = await historyListVersions("Shared");
    expect(versionsInB).toEqual([]);

    wiki = wikiA;
    wikiB.disposeWikiShellIframe();
  });
});
