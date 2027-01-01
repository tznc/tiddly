import { describe, expect, it } from "vitest";

import { buildDocRequest, type DocWiki } from "./assemble";

const wikiOf = (notes: Record<string, Record<string, unknown>>): DocWiki => ({
  filterTiddlers: () => [],
  getTiddler: (title) => (notes[title] ? { fields: notes[title] } : undefined),
  getTiddlerText: (title) => notes[title]?.text as string | undefined,
  renderText: (_out, _type, text) => text,
});

const sources = (notes: Record<string, Record<string, unknown>>) =>
  buildDocRequest(wikiOf(notes), "Note").sections.map((section) => section.source);

describe("task fields in an export", () => {
  it("writes one plain line with state, priority and dates above each note's text", () => {
    expect(
      sources({
        Note: {
          type: "text/x-markdown",
          text: "Body\n\n{{Sub}}",
          todo: "TODO",
          priority: "A",
          scheduled: "2026-12-20T09:00 +1w -2d",
          deadline: "2026-12-24",
        },
        Sub: {
          type: "text/x-markdown",
          text: "More",
          todo: "DONE",
          closed: "2026-12-21T14:00",
        },
      }),
    ).toEqual([
      "TODO · Priority A · Scheduled 2026-12-20 09:00, repeats every week, warns 2 days before · Deadline 2026-12-24",
      "Body",
      "DONE · Closed 2026-12-21 14:00",
      "More",
    ]);
  });

  it("adds nothing to a note without task fields, and keeps a value it cannot read as plain text", () => {
    expect(sources({ Note: { type: "text/x-markdown", text: "Body" } })).toEqual(["Body"]);
    expect(
      sources({
        Note: { type: "text/x-markdown", text: "", scheduled: "*soon*" },
      }),
    ).toEqual(["Scheduled \\*soon\\*"]);
  });

  it("adds nothing with Org-mode off", () => {
    expect(
      sources({
        Note: { type: "text/x-markdown", text: "Body", todo: "TODO" },
        "$:/config/Plugins/Disabled/$:/plugins/tiddly-app-org": { text: "yes" },
      }),
    ).toEqual(["Body"]);
  });
});

describe("Org dates and logbook in an export", () => {
  const org = (text: string) => sources({ Note: { type: "text/x-org", text } })[0];

  it("writes planning lines as text, below the property drawer", () => {
    expect(
      org(
        "* TODO Ship\n  SCHEDULED: <2026-12-20 Sun 09:00 +1w> DEADLINE: <2026-12-24 Thu>\n  :PROPERTIES:\n  :Effort: 1:00\n  :END:\nBody\n** DONE Sub\nCLOSED: [2026-12-21 Mon 14:00]",
      ),
    ).toBe(
      "* TODO Ship\n  :PROPERTIES:\n  :Effort: 1:00\n  :END:\n\nScheduled 2026-12-20 09:00, repeats every week · Deadline 2026-12-24\n\nBody\n** DONE Sub\n\nClosed 2026-12-21 14:00\n",
    );
  });

  it("writes logbook entries as a list", () => {
    expect(
      org(
        '* TODO Ship\n:LOGBOOK:\nCLOCK: [2026-12-19 Sat 10:00]--[2026-12-19 Sat 11:30] =>  1:30\nCLOCK: [2026-12-20 Sun 08:00]\n- State "WAIT"       from "TODO"       [2026-12-18 Fri 09:00] \\\\\n  waiting\n:END:\nBody',
      ),
    ).toBe(
      '* TODO Ship\n\n- Clock 2026-12-19 10:00 to 2026-12-19 11:30, 1:30\n- Clock 2026-12-20 08:00\n- State "WAIT"       from "TODO"       2026-12-18 09:00 \\\\\n  waiting\n\n\nBody',
    );
  });

  it("leaves code blocks and dates in running text as they are", () => {
    const text =
      "Meet <2026-12-20 Sun>.\nSCHEDULED: <2026-12-22 Tue>\n#+begin_src org\n* H\nSCHEDULED: <2026-12-22 Tue>\n:LOGBOOK:\n:END:\n#+end_src";
    expect(org(text)).toBe(text);
  });

  it("ends the logbook list before a list that follows it", () => {
    expect(org("* H\n:LOGBOOK:\nCLOCK: [2026-12-20 Sun 08:00]\n:END:\n- mine")).toBe(
      "* H\n\n- Clock 2026-12-20 08:00\n\n\n- mine",
    );
  });

  it("goes on after a block that is never closed", () => {
    expect(org("#+begin_src js\n* H\nSCHEDULED: <2026-12-22 Tue>")).toBe(
      "#+begin_src js\n* H\n\nScheduled 2026-12-22\n",
    );
  });
});
