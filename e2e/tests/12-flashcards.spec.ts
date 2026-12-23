import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { startFakeAnki, type FakeAnki } from "../../tests/fake-anki.ts";
import { capture } from "../capture.ts";
import { tidFiles } from "../disk.ts";
import { button, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";
import { refocus } from "../native.ts";

let anki: FakeAnki | undefined;

test.beforeAll(async () => {
  anki = await startFakeAnki([
    {
      id: "10",
      deck: "Spanish",
      question: "perro<script>parent.parent.document.title = 'pwned'</script>",
      answer: "dog",
      queue: "review",
    },
  ]);
  process.env.TIDDLY_ANKICONNECT_URL = anki.url;
});

test.afterAll(async () => {
  delete process.env.TIDDLY_ANKICONNECT_URL;
  await anki?.close();
});

const app = useApp("flashcards");
let dir = "";

test.beforeAll(async () => {
  dir = await openNewWiki(app, "flashcards");
});

test("grading a card in a note saves its schedule to disk", async () => {
  writeFileSync(
    join(dir, "tiddlers", "Geography.tid"),
    "title: Geography\ntype: text/vnd.tiddlywiki\n\nCapital of France :: Paris\n",
  );
  await refocus(app.pid);
  const ui = wiki(app.page);
  await expect.poll(() => ui.eval<boolean>("return win.$tw.wiki.tiddlerExists('Geography');")).toBe(true);

  await ui.click(button("Review view"));
  expect(await ui.text({ css: ".tiddly-srs-question" })).toBe("Capital of France");
  await ui.click(button(/Show answer/));
  expect(await ui.text({ css: ".tiddly-srs-answer" })).toBe("Paris");
  await capture(app.page, "flashcards-01-answer", [
    "The Review view shows 'Capital of France' above 'Paris'.",
    "Again, Hard, Good and Easy buttons show interval previews.",
  ]);
  await ui.click(button(/^Good/));

  await expect
    .poll(() => readFileSync(join(dir, "tiddlers", "Geography.tid"), "utf8"), {
      message: "the card gets its id marker",
    })
    .toMatch(/Capital of France :: Paris <!--srs:[0-9a-z]+-->/);
  await expect
    .poll(() => [...tidFiles(dir).keys()].filter((title) => title.startsWith("$:/srs/state/")).length, {
      message: "the schedule is on disk",
    })
    .toBe(1);
});

test("an Anki deck is reviewed through AnkiConnect without running card scripts", async () => {
  const ui = wiki(app.page);
  await ui.click(button(/Anki · Spanish/));
  const question = 'iframe[aria-label="Anki card question"]';
  await expect.poll(() => ui.count({ css: question }), { message: "the Anki card renders" }).toBe(1);
  expect(
    await ui.eval<string | null>(`return doc.querySelector(${JSON.stringify(question)}).getAttribute("sandbox");`),
  ).toBe("");
  await ui.click(button(/Show answer/));
  await expect.poll(() => ui.count({ css: 'iframe[aria-label="Anki card answer"]' })).toBe(1);
  await capture(app.page, "flashcards-02-anki-answer", [
    "An 'Anki · Spanish' chip is selected and the card frame shows 'perro' above 'dog'.",
    "The grade buttons show Anki's intervals 1m, 6m, 10m and 4d.",
  ]);
  await ui.click(button(/^Good/));
  await expect
    .poll(() => anki?.answers, { message: "Anki records the answer" })
    .toEqual([{ cardId: "10", rating: "good" }]);
  expect(await app.page.evaluate<string>("document.title")).not.toBe("pwned");
});
