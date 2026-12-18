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
* WAIT Hear back from facilities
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
  const editor = (await waitFor(() => {
    const el = iframeDoc.querySelector(
      `.tc-tiddler-frame[data-tiddler-title="${draft}"] .tiddly-org-source .cm-content`,
    );
    if (!el) throw new Error("source editor not mounted yet");
    return el;
  })) as HTMLElement;
  const draftText = () => String(tw.wiki.getTiddler(draft)?.fields.text);
  expect(editor.textContent).toContain("* TODO [#B] Plan next week :review:");
  expect(
    iframeDoc.querySelector(
      `.tc-tiddler-frame[data-tiddler-title="${draft}"] .ProseMirror`,
    ),
  ).toBeNull();
  await captureDocument(iframeDoc, {
    name: "org-source-editor-01-editing",
    expectations: [
      "The draft shows a CodeMirror source editor with the Org text as literal markup ('* TODO [#B]', 'SCHEDULED:', '- [X]', '[[Project list]]'), one source line per row.",
      "The three heading lines are bold and coloured, while the heading stars and the link's [[ ]] brackets are dimmed; body lines stay plain and there is no rich-text toolbar.",
    ],
  });

  // The cursor starts on the first heading. M-Down moves its whole subtree below its sibling.
  await user.click(editor);
  await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
  await waitFor(() =>
    expect(draftText()).toBe(
      `* WAIT Hear back from facilities\n${ORG.replace("* WAIT Hear back from facilities\n", "")}`.trimEnd() +
        "\n",
    ),
  );
  // TAB folds the subtree; M-Right demotes the heading under its new sibling.
  await user.keyboard("{Tab}");
  await waitFor(() =>
    expect(
      editor.parentElement?.querySelector(".cm-foldPlaceholder"),
    ).not.toBeNull(),
  );
  await captureDocument(iframeDoc, {
    name: "org-source-editor-02-moved-folded",
    expectations: [
      "The editor's first line is now '* WAIT Hear back from facilities'.",
      "The '* TODO [#B] Plan next week :review:' heading follows it, folded: its body lines are hidden behind a small fold placeholder.",
    ],
  });
  await user.keyboard("{Alt>}{ArrowRight}{/Alt}");
  await waitFor(() =>
    expect(draftText()).toContain("\n** TODO [#B] Plan next week :review:"),
  );

  await user.click(
    await frame(draft).findByTitle(/Confirm changes/i, { selector: "button" }),
  );
  await waitFor(() =>
    expect(String(tw.wiki.getTiddler(TITLE)?.fields.text)).toMatch(
      /^\* WAIT Hear back from facilities\n\*\* TODO \[#B\] Plan next week/,
    ),
  );
  expect(tw.wiki.getTiddler(TITLE)?.fields.type).toBe("text/x-org");
  await waitFor(() =>
    expect(frame(TITLE).getByText("Hear back from facilities")).toBeTruthy(),
  );
  await captureDocument(iframeDoc, {
    name: "org-source-editor-03-saved",
    expectations: [
      "The tiddler is back in view mode, rendered as Org: 'WAIT Hear back from facilities' is the first, largest heading.",
      "'Plan next week' (TODO, #B) is now a smaller sub-heading below it, followed by its checkbox list and 'NEXT Book the meeting room'.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
