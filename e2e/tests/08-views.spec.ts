import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { tidFiles } from "../disk.ts";
import { button, wiki } from "../dom.ts";
import { openNewWiki } from "../flows.ts";
import { useApp } from "../harness.ts";

const app = useApp("views");
let dir = "";

const views: [string | RegExp, string][] = [
  [/^Inbox/, "$:/plugins/tiddly-inbox/ui/InboxView"],
  ["Calendar view", "$:/plugins/tiddly-calendar/ui/CalendarView"],
  ["Zettelkasten", "$:/plugins/tiddly-zettelkasten/ui/ZettelkastenView"],
  ["Workflows view", "$:/plugins/tiddly-workflows/ui/WorkflowsView"],
  ["Trash view", "$:/plugins/tiddly-trash/ui/TrashView"],
  ["Graph view", "$:/plugins/tiddly-graph/ui/GraphView"],
];

test.beforeAll(async () => {
  dir = await openNewWiki(app, "views");
});

for (const [name, title] of views) {
  test(`${title} opens without an editable body`, async () => {
    const ui = wiki(app.page);
    await ui.click(button(name));
    const frame = `.tc-tiddler-frame[data-tiddler-title="${title}"]`;
    // Views ship as plugin shadows, so they render as wikitext, not in the block editor.
    await expect
      .poll(() => ui.count({ css: `${frame} .tc-tiddler-body > *` }), { message: "the view renders" })
      .toBeGreaterThan(0);
    const editable = await ui.eval<number>(
      `return Array.prototype.filter.call(doc.querySelectorAll(${JSON.stringify(`${frame} .ProseMirror[contenteditable="true"]`)}),
         function (el) { return !el.parentElement.closest('.ProseMirror'); }).length;`,
    );
    expect(editable, "editable editors in the view").toBe(0);
    expect(tidFiles(dir).has(title), `${title}.tid on disk`).toBe(false);
  });
}

test("the Trash view shows no editor toolbar", async () => {
  const ui = wiki(app.page);
  await ui.click(button("Trash view"));
  await capture(app.page, "views-01-trash", [
    "The Trash view shows its heading and empty state.",
    "No editor toolbar (undo, headings, bold) is shown above it.",
  ]);
});
