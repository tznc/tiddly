import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

const views: [string | RegExp, string][] = [
  [/^Inbox/, "$:/plugins/tiddly-inbox/ui/InboxView"],
  ["Calendar view", "$:/plugins/tiddly-calendar/ui/CalendarView"],
  ["Zettelkasten", "$:/plugins/tiddly-zettelkasten/ui/ZettelkastenView"],
  ["Workflows view", "$:/plugins/tiddly-workflows/ui/WorkflowsView"],
  ["Trash view", "$:/plugins/tiddly-trash/ui/TrashView"],
  ["Graph view", "$:/plugins/tiddly-graph/ui/GraphView"],
];

const tidBasename = (title: string) => `${title.replace(/[:/]/g, "_")}.tid`;

/* Views ship as plugin shadows: they render as wikitext, never in the block editor, and never save to disk. */
describe("first-party views", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it.each(views)(
    "%s opens %s without an editable body",
    async (name, title) => {
      render(<App />);
      wiki = new TestWiki();
      const { iframeBody, iframeQueries, user } = await wiki.open();

      await user.click(await iframeQueries.findByRole("button", { name }));
      const frame = await waitFor(() => {
        const element = iframeBody.querySelector<HTMLElement>(`.tc-tiddler-frame[data-tiddler-title="${title}"]`);
        expect(element?.querySelector(".tc-tiddler-body > *")).toBeTruthy();
        return element!;
      });

      const editable = [...frame.querySelectorAll('.ProseMirror[contenteditable="true"]')].filter(
        (el) => !el.parentElement?.closest(".ProseMirror"),
      );
      expect(editable).toHaveLength(0);
      expect(wiki.listTidBasenames()).not.toContain(tidBasename(title));
    },
    20000,
  );
});
