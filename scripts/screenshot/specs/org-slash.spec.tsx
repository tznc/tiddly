import { render, waitFor, within } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { twPutTiddler, twReloadWikiStore } from "../../../src/lib/api";
import { captureDocument } from "../capture";

type Tw = {
  wiki: {
    getTiddler(t: string): { fields: Record<string, unknown> };
    addTiddler(t: unknown): void;
  };
  Tiddler: new (...parts: unknown[]) => unknown;
};

it("captures Org slash commands and Mod-Shift-T setting task fields", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeWin, user } = await wiki.open();
  await twPutTiddler("Renew passport", {
    text: "",
    type: "text/vnd.tiddlywiki",
  });
  await twReloadWikiStore();
  await waitForTiddlerSynced(iframeWin, "Renew passport");
  const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
  tw.wiki.addTiddler(
    new tw.Tiddler(tw.wiki.getTiddler("$:/StoryList"), {
      list: "[[Renew passport]]",
    }),
  );
  const fields = () => tw.wiki.getTiddler("Renew passport").fields;
  const frame = () => {
    const el = iframeDoc.querySelector('.tc-tiddler-frame[data-tiddler-title="Renew passport"]');
    if (!el) throw new Error("frame not mounted yet");
    return el as HTMLElement;
  };
  const editor = await waitFor(() => {
    const el = frame().querySelector<HTMLElement>(".ProseMirror");
    if (!el) throw new Error("editor not mounted yet");
    return el;
  });

  await user.click(editor);
  await user.keyboard("/todo{Enter}/priority{Enter}");
  await waitFor(() => expect(fields().priority).toBe("A"));
  expect(fields().todo).toBe("TODO");
  await user.keyboard("/dead");
  const menu = await waitFor(() => {
    const items = Array.from(iframeDoc.querySelectorAll("body > div.fixed button")).map((b) => b.textContent);
    expect(items).toContain("Set deadline…");
    return items;
  });
  expect(menu).toEqual(["Set deadline…"]);

  await captureDocument(iframeDoc, {
    name: "org-slash-01-menu",
    expectations: [
      "The toolbar of 'Renew passport' shows a 'TODO' chip and a '#A' priority chip.",
      "A slash menu lists only 'Set deadline…' for the typed '/dead' (jsdom has no layout, so the menu sits at the top-left corner).",
    ],
  });

  await user.keyboard("{Enter}");
  const picker = await waitFor(() => {
    const el = iframeDoc.querySelector<HTMLElement>(".tiddly-org-date-picker");
    expect(el).toBeTruthy();
    return el as HTMLElement;
  });
  await captureDocument(iframeDoc, {
    name: "org-slash-02-date-picker",
    expectations: ["A popover headed 'Deadline' holds a calendar of the current month and a 'Clear' button."],
  });

  await user.click(within(picker).getAllByRole("gridcell")[14].firstElementChild as HTMLElement);
  await waitFor(() => expect(fields().deadline).toMatch(/^\d{4}-\d{2}-\d{2}$/));
  await user.keyboard("{Control>}{Shift>}t{/Shift}{/Control}");
  await waitFor(() => expect(fields().todo).toBe("NEXT"));
  expect(String(fields().text ?? "").trim()).toBe("");

  await captureDocument(iframeDoc, {
    name: "org-slash-03-after",
    expectations: [
      "The date popover is gone and the editor body is empty (no slash text left behind).",
      "The toolbar chip now reads 'NEXT' (cycled by Mod-Shift-T) beside the '#A' priority chip.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
