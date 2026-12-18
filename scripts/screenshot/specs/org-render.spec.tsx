import { render, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { twPutTiddler, twReloadWikiStore } from "../../../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const TITLE = "Thesis plan.org";
const ORG = `#+TITLE: Thesis plan
* TODO [#A] Draft chapter 2 :thesis:writing:
  SCHEDULED: <2026-12-21 Mon 09:00 +1w> DEADLINE: <2027-01-15 Fri>
  :PROPERTIES:
  :ID: 6f1c2a
  :EFFORT: 3h
  :END:
Rewrite the /methods/ section around the *new dataset*, and cite [cite:@smith2020].
Background is in [[Literature review]] and [[file:notes/sources.org][the source notes]];
the meeting note is [[id:6f1c2a-meeting][linked by id]].[fn:1]
** DONE Collect references
- [X] Export the Zotero library
- [ ] Check the =.bib= keys
  1. duplicates
  2. missing DOIs
** NEXT Run the analysis
#+BEGIN_SRC python
results = run(model, data, seed=42)
#+END_SRC
#+BEGIN_QUOTE
Measure twice, cut once.
#+END_QUOTE
| Chapter | Words | Status |
|---------+-------+--------|
| 1       | 4200  | done   |
| 2       | 1800  | draft  |

[fn:1] Ask the supervisor before Friday.
`;

it("captures a text/x-org tiddler rendered in the story river", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeWin, user } = await wiki.open();
  await twPutTiddler(TITLE, { type: "text/x-org", text: ORG });
  await twReloadWikiStore();
  await waitForTiddlerSynced(iframeWin, TITLE);

  const tw = (
    iframeWin as unknown as {
      $tw: {
        wiki: {
          getTiddler(
            t: string,
          ): { fields: Record<string, unknown> } | undefined;
          addTiddler(t: unknown): void;
        };
        Tiddler: new (...parts: unknown[]) => unknown;
      };
    }
  ).$tw;
  tw.wiki.addTiddler(
    new tw.Tiddler(tw.wiki.getTiddler("$:/StoryList"), {
      list: `[[${TITLE}]]`,
    }),
  );

  const frameEl = () => {
    const el = iframeDoc.querySelector(
      `.tc-tiddler-frame[data-tiddler-title="${TITLE}"]`,
    ) as HTMLElement | null;
    if (!el?.querySelector(".tiddly-org-body"))
      throw new Error("org body not rendered yet");
    return el;
  };
  await waitFor(() => frameEl());
  const body = within(
    frameEl().querySelector(".tiddly-org-body") as HTMLElement,
  );
  expect(
    (await body.findByText("TODO")).classList.contains("tiddly-org-chip"),
  ).toBe(true);
  expect(body.getByText("Literature review").tagName).toBe("A");
  // The parse tree holds <$tiddly-cite> from the first render; the widget shows the source text
  // until its async cite_render call (Rust, via the bridge) answers, then swaps in the result.
  const cite = frameEl().querySelector("span.tiddly-cite") as HTMLElement;
  expect(cite.textContent).toBe("[cite:@smith2020]");
  await waitFor(() => expect(cite.textContent).not.toBe("[cite:@smith2020]"));
  expect(
    body.getByText("Measure twice, cut once.").closest("blockquote"),
  ).not.toBeNull();
  const drawer = frameEl().querySelector(
    "details.tiddly-org-drawer",
  ) as HTMLDetailsElement;
  expect(drawer.open).toBe(false);

  await captureDocument(iframeDoc, {
    name: "org-render-01-rendered",
    expectations: [
      "The first heading reads 'Draft chapter 2' with an outlined 'TODO' chip and a dimmer '#A' chip before it, and ':thesis' ':writing' tags at the right.",
      "Below it are two small 'SCHEDULED 2026-12-21 Mon 09:00 +1w' and 'DEADLINE 2027-01-15 Fri' badges and a collapsed 'PROPERTIES' line.",
      "The body shows bold/italic text, links, a citation formatted by tiddly-cite ('(smith2020?)', as the key is not in any library) instead of '[cite:@smith2020]', a nested checkbox list, a code block, a quote and a 3-column table.",
    ],
  });

  await user.click(body.getByText("PROPERTIES"));
  await waitFor(() => expect(drawer.open).toBe(true));
  await captureDocument(iframeDoc, {
    name: "org-render-02-drawer-open",
    expectations: [
      "The PROPERTIES drawer is expanded and shows ':ID: 6f1c2a' and ':EFFORT: 3h'.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
