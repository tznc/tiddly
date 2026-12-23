import { render, waitFor, within } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { twPutTiddler, twReloadWikiStore } from "../../../src/lib/api";
import { captureDocument } from "../capture";

it("captures cycling a note's task state and priority from the ViewToolbar", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeWin, user } = await wiki.open();
  await twPutTiddler("Write thesis outline", { text: "Chapters 1–3 first." });
  await twReloadWikiStore();
  await waitForTiddlerSynced(iframeWin, "Write thesis outline");

  const tw = (
    iframeWin as unknown as {
      $tw: {
        wiki: { getTiddler(t: string): { fields: Record<string, unknown> } | undefined; addTiddler(t: unknown): void };
        Tiddler: new (...parts: unknown[]) => unknown;
      };
    }
  ).$tw;
  tw.wiki.addTiddler(new tw.Tiddler(tw.wiki.getTiddler("$:/StoryList"), { list: "[[Write thesis outline]]" }));
  const fields = () => tw.wiki.getTiddler("Write thesis outline")?.fields ?? {};

  const frame = () => {
    const el = iframeDoc.querySelector(
      '.tc-tiddler-frame[data-tiddler-title="Write thesis outline"]',
    ) as HTMLElement | null;
    if (!el) throw new Error("tiddler frame not mounted yet");
    return within(el);
  };
  await waitFor(() => frame());
  await user.click(await frame().findByTitle("More actions", { selector: "button" }));
  const stateBtn = await frame().findByTitle("Cycle task state", { selector: "button" });
  expect(frame().queryByTitle("Cycle priority")).toBeNull();

  await captureDocument(iframeDoc, {
    name: "org-task-state-01-before",
    expectations: [
      "The 'Write thesis outline' tiddler's More menu lists 'Cycle task state' with a clock-face icon.",
      "No TODO keyword or priority text is shown in the tiddler's toolbar.",
    ],
  });

  await user.click(stateBtn);
  await waitFor(() => expect(fields().todo).toBe("TODO"));
  await user.click(await frame().findByTitle("Cycle priority", { selector: "button" }));
  await waitFor(() => expect(fields().priority).toBe("A"));
  expect((await frame().findByTitle("Cycle task state", { selector: "button" })).textContent).toContain("TODO");
  expect((await frame().findByTitle("Cycle priority", { selector: "button" })).textContent).toContain("#A");

  await captureDocument(iframeDoc, {
    name: "org-task-state-02-todo-priority",
    expectations: [
      "The toolbar now shows the text 'TODO' as an outlined chip where the clock icon was.",
      "A '#A' priority chip appears beside 'TODO', visibly separated from it.",
    ],
  });

  for (const expected of ["NEXT", "WAIT", "DONE"]) {
    await user.click(await frame().findByTitle("Cycle task state", { selector: "button" }));
    await waitFor(() => expect(fields().todo).toBe(expected));
  }
  expect(String(fields().closed)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  expect((await frame().findByTitle("Cycle task state", { selector: "button" })).textContent).toContain("DONE");

  await captureDocument(iframeDoc, {
    name: "org-task-state-03-done",
    expectations: ["The toolbar shows 'DONE' and the '#A' priority chip, after cycling through NEXT and WAIT."],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
