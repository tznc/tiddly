import { describe, expect, it, vi } from "vitest";

import type { CiteItem, DocRequest } from "../../../lib/api";
import { withCitations, type CiteWiki } from "./citations";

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

it("keeps the key in Markdown for a widget that shows its cached citation", async () => {
  const source = `<span class="tiddly-cite" data-source="[@a]" data-items='[{"key":"a"}]'>(Lee)</span>`;
  const docs_render = vi.fn(async (request: DocRequest) => request.sections[0].source);
  const out = await withCitations(wiki(true), { cite_render, docs_render }, request(["html", source]), "markdown");
  expect(out.sections[0].source).toBe("[@a]");
});
