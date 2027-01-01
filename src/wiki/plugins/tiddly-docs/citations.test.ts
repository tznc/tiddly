import { describe, expect, it, vi } from "vitest";

import type { CiteItem, DocRequest } from "../../../lib/api";
import { markCitations, withCitations, type CiteWiki } from "./citations";

const wiki = (enabled: boolean): CiteWiki => ({
  getTiddler: () => (enabled ? { fields: {} } : undefined),
});

const cite_render = vi.fn(async (groups: CiteItem[][]) => ({
  citations: groups.map((_, index) => `<span class="citation">[${index + 1}]</span>`),
  bibliography: [
    { key: "a", html: '1. <em>A *title*</em> <a href="https://x.test/(1)">link</a><img src=x onerror=alert(1)>' },
  ],
  missing: ["nobody"],
  warning: null,
}));

const request = (...sources: [string, string][]): DocRequest => ({
  title: "T",
  sections: sources.map(([format, source]) => ({ title: null, format, source })),
});

describe("withCitations", () => {
  it("leaves the export as it was while Citations is off", async () => {
    const before = request(["markdown", "[@a] <<bibliography>>"], ["html", "<p>[@a]</p>"]);
    expect(await withCitations(wiki(false), { cite_render }, before, "pdf")).toBe(before);
    expect(cite_render).not.toHaveBeenCalled();
  });

  it("numbers through every section, skips code, and writes the list as Markdown", async () => {
    const code = "```\n[@a]\n```\n\n    @a in indented code\n\n`@a` $x@a$ <a@b.test> [t](/@a) \\@a";
    const item = '<p><span class="tiddly-cite" data-items="[{&quot;key&quot;:&quot;a&quot;}]">[@a]</span></p>';
    const out = await withCitations(
      wiki(true),
      { cite_render },
      request(
        ["markdown", `${code}\n\nOne [@a], @nobody. 10^2^[@a]\n\n<<bibliography>>`],
        ["html", item],
        ["latex", "@a"],
      ),
      "docx",
    );
    expect(cite_render.mock.lastCall?.[0]).toHaveLength(4);
    const [markdown, html, latex] = out.sections.map((section) => section.source);
    expect(markdown).toContain(code);
    expect(markdown).toContain("One \\[1\\], @nobody. 10^2^\\[3\\]");
    expect(markdown).toContain("1\\. *A \\*title\\** [link](<https://x.test/(1)>)");
    expect(html).toBe("<p><span>[4]</span></p>");
    expect(latex).toBe("@a");
    expect(markdown).not.toContain("onerror");
    expect(out.sections).toHaveLength(3);
  });

  it("adds a reference list at the end when the note places none", async () => {
    const out = await withCitations(wiki(true), { cite_render }, request(["markdown", "[@a]"]), "html");
    expect(out.sections.at(-1)?.source).toContain('<div id="refs" class="references"><div class="csl-entry">');
  });
});

describe("withCitations on input it must not trip on", () => {
  const cited = async (source: string, format = "markdown", bridge = { cite_render }) =>
    (await withCitations(wiki(true), bridge, request([format, source]), "docx")).sections[0].source;

  it("skips a fenced block in a list item or a quote, and still cites what follows it", async () => {
    const list = "- ```py\n  a = 1\n\n  [@a]\n  ```";
    const quote = "> ~~~\n> [@a]\n> ~~~";
    const out = await cited(`${list}\n\n${quote}\n\nThen [@a].`);
    expect(out).toContain(list);
    expect(out).toContain(quote);
    expect(out).toContain("Then \\[1\\].");
  });

  it("does not take a line of inline code in three backticks for the start of a fenced block", async () => {
    expect(await cited("```x``` is code.\n\nThen [@a].")).toContain("Then \\[1\\].");
  });

  it.each(["nonsense", "{}", "[]", "[1]"])(
    "leaves a citation widget with the items %s as written, and formats the others",
    async (items) => {
      const widget = (value: string, source: string) =>
        `<span class="tiddly-cite" data-items='${value}'>${source}</span>`;
      const out = await cited(`${widget(items, "[@bad]")} ${widget('[{"key":"a"}]', "[@a]")}`, "html");
      expect(out).toContain(">[@bad]</span>");
      expect(out).toContain("<span>[1]</span>");
    },
  );

  it("exports the keys as written when the formatter fails", async () => {
    const failing = { cite_render: vi.fn(() => Promise.reject(new Error("bad style"))) };
    expect(await cited("One [@a].", "markdown", failing)).toBe("One [@a].");
  });
});

describe("markCitations, for a table that TiddlyWiki drew from Markdown", () => {
  const items = (html: string) => {
    const holder = document.createElement("div");
    holder.innerHTML = markCitations(wiki(true), html);
    return [...holder.querySelectorAll("span.tiddly-cite")].map((span) => [
      span.textContent,
      JSON.parse(span.getAttribute("data-items")!) as unknown,
    ]);
  };

  it("marks groups, bare keys and unknown words as the widget does", () => {
    expect(items('<td>[see @a &amp; "b", p. 3; -@b] and @nobody</td>')).toEqual([
      [
        '[see @a & "b", p. 3; -@b]',
        [
          { key: "a", prefix: "see", suffix: ' & "b", p. 3' },
          { key: "b", suppressAuthor: true },
        ],
      ],
      ["@nobody", [{ key: "nobody", authorInText: true }]],
    ]);
  });

  it("leaves code, links, e-mail addresses and citations already marked", () => {
    const html =
      '<td><code>[@a]</code><pre>@a</pre><a href="x">@a</a> a@b.org <span class="tiddly-cite">[@a]</span></td>';
    expect(markCitations(wiki(true), html)).toBe(html);
  });

  it("changes nothing while Citations is off", () => {
    expect(markCitations(wiki(false), "<td>[@a]</td>")).toBe("<td>[@a]</td>");
  });

  it("numbers a marked table in document order with the text around it", async () => {
    const table = markCitations(wiki(true), "<table><tr><td>[@b]</td></tr></table>");
    const out = await withCitations(
      wiki(true),
      { cite_render },
      request(["markdown", "[@a]"], ["html", table], ["markdown", "[@c]"]),
      "docx",
    );
    expect(cite_render.mock.lastCall?.[0].map((group) => group[0].key)).toEqual(["a", "b", "c"]);
    expect(out.sections[1].source).toContain("<span>[2]</span>");
  });
});

describe("withCitations on a Markdown section", () => {
  const cited = async (section: object, more: object = {}) =>
    (
      await withCitations(
        { ...wiki(true), ...more },
        { cite_render },
        { sections: [{ title: null, format: "markdown", source: "", ...section }] },
        "docx",
      )
    ).sections[0].source;

  it("runs a list filter with the note as the current tiddler", async () => {
    vi.stubGlobal("$tw", {
      rootWidget: {
        makeFakeWidgetWithVariables: (vars: Record<string, string>) => ({ getVariable: (name: string) => vars[name] }),
      },
    });
    const filterTiddlers = vi.fn((_: string, widget?: { getVariable(name: string): string }) => [
      widget?.getVariable("currentTiddler") ?? "",
    ]);
    await cited({ source: '<<bibliography "[all[current]]">>', owner: "Md" }, { filterTiddlers });
    expect(filterTiddlers.mock.results[0]?.value).toEqual(["Md"]);
    vi.unstubAllGlobals();
  });

  it("reads a list of one entry as that entry, not as a filter", async () => {
    const filterTiddlers = vi.fn(() => []);
    await cited({ source: 'x\n\n<$tiddly-bibliography entry="@a"/>' }, { filterTiddlers });
    expect(filterTiddlers).not.toHaveBeenCalled();
    expect(cite_render.mock.lastCall?.[0]).toEqual([[{ key: "a" }]]);
  });

  it("skips all of an indented code block that has a blank line in it", async () => {
    const code = "    [@a]\n\n    [@a]";
    const out = await cited({ source: `Text.\n\n${code}\n\nThen [@a].` });
    expect(out).toContain(code);
    expect(out).toContain("Then \\[1\\].");
  });

  it("formats the citations beside a list whose groups cannot be read", async () => {
    const source = `<div class="tiddly-bibliography" data-groups="x"></div><span class="tiddly-cite" data-items='[{"key":"a"}]'>[@a]</span>`;
    expect(await cited({ format: "html", source })).toContain("<span>[1]</span>");
  });
});

it("keeps the key in Markdown for a widget that shows its cached citation", async () => {
  const source = `<span class="tiddly-cite" data-source="[@a]" data-items='[{"key":"a"}]'>(Lee)</span>`;
  const docs_render = vi.fn(async (request: DocRequest) => request.sections[0].source);
  const out = await withCitations(wiki(true), { cite_render, docs_render }, request(["html", source]), "markdown");
  expect(out.sections[0].source).toBe("[@a]");
});
