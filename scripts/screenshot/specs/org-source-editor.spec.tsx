import { render, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { twPutTiddler, twReloadWikiStore } from "../../../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const TITLE = "Weekly review.org";
const ORG = `* TODO [#B] Plan next week :review:
  SCHEDULED: <2026-12-21 Mon>
- [X] Clear the inbox
- [ ] Update the [[Project list]]
** NEXT Book the meeting room
`;

type Tw = {
  wiki: {
    getTiddler(t: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(t: unknown): void;
  };
  Tiddler: new (...parts: unknown[]) => unknown;
};

it("captures editing a text/x-org tiddler as Org source", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeWin, user } = await wiki.open();
  await twPutTiddler(TITLE, { type: "text/x-org", text: ORG });
  await twReloadWikiStore();
  await waitForTiddlerSynced(iframeWin, TITLE);
  const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
  tw.wiki.addTiddler(
    new tw.Tiddler(tw.wiki.getTiddler("$:/StoryList"), {
      list: `[[${TITLE}]]`,
    }),
  );

  const frame = (title: string) => {
    const el = iframeDoc.querySelector(
      `.tc-tiddler-frame[data-tiddler-title="${title}"]`,
    ) as HTMLElement | null;
    if (!el) throw new Error(`${title} not mounted yet`);
    return within(el);
  };
  await waitFor(() => frame(TITLE));
  await user.click(
    await frame(TITLE).findByTitle("Edit Org source", { selector: "button" }),
  );

  // TW names drafts after the user: "Draft of 'X' by <username>".
  const draft = `Draft of '${TITLE}' by local`;
  await waitFor(() => frame(draft));
  const textarea = (await waitFor(() => {
    const el = iframeDoc.querySelector(
      `.tc-tiddler-frame[data-tiddler-title="${draft}"] textarea.tiddly-org-source`,
    );
    if (!el) throw new Error("source editor not mounted yet");
    return el;
  })) as HTMLTextAreaElement;
  expect(textarea.value).toBe(ORG);
  expect(
    iframeDoc.querySelector(
      `.tc-tiddler-frame[data-tiddler-title="${draft}"] .ProseMirror`,
    ),
  ).toBeNull();

  await captureDocument(iframeDoc, {
    // Captured before typing: the screenshot serializer keeps a textarea's initial text, not its value.
    name: "org-source-editor-01-editing",
    expectations: [
      "The tiddler is in edit mode with a plain monospace text area (no formatting toolbar) showing the Org source, starting '* TODO [#B] Plan next week :review:'.",
      "The Org markup ('* TODO', '[#B]', 'SCHEDULED:', '- [X]', '[[Project list]]') shows as literal text, with no rich-text formatting inside the editor.",
    ],
  });

  await user.type(textarea, "** WAIT Hear back from facilities", {
    initialSelectionStart: ORG.length,
    initialSelectionEnd: ORG.length,
  });

  await user.click(
    await frame(draft).findByTitle(/Confirm changes/i, { selector: "button" }),
  );
  await waitFor(() =>
    expect(String(tw.wiki.getTiddler(TITLE)?.fields.text)).toContain(
      "** WAIT Hear back from facilities",
    ),
  );
  expect(tw.wiki.getTiddler(TITLE)?.fields.type).toBe("text/x-org");
  await waitFor(() =>
    expect(frame(TITLE).getByText("Hear back from facilities")).toBeTruthy(),
  );
  await captureDocument(iframeDoc, {
    name: "org-source-editor-02-saved",
    expectations: [
      "The tiddler is back in view mode, rendered as Org: a 'TODO' chip heading 'Plan next week' and a checkbox list.",
      "A new sub-heading 'Hear back from facilities' appears at the bottom with its own task chip.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
