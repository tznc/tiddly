import assert from "node:assert/strict";
import { test } from "node:test";
import { markdownHeaders, toMarkdown } from "./markdown-pages.ts";
import { markdownPath } from "./markdown-path.ts";

const docs = [
  { source: "@site/docs/intro.md", permalink: "/docs/" },
  { source: "@site/docs/guides/import.md", permalink: "/docs/guides/import/" },
  { source: "@site/docs/reference/plugins/index.md", permalink: "/docs/reference/plugins/" },
];
const convert = (raw: string, doc = docs[1]!) => toMarkdown(raw, doc, docs, "https://tiddly.app");

test("a page's Markdown copy sits at the page's address with .md in place of the last slash", () => {
  assert.equal(markdownPath("/docs/guides/import/"), "/docs/guides/import.md");
  assert.equal(markdownPath("/docs/guides/import"), "/docs/guides/import.md");
  assert.equal(markdownPath("/docs/"), "/docs.md");
});

test("drops the front matter, imports and comments that only the site build reads", () => {
  const raw = "---\ntitle: Import\n---\n\n{/* Generated. */}\n\nimport X from '@site/src/X';\n\n# Import\n\nText.\n";
  assert.equal(convert(raw), "# Import\n\nText.\n");
});

test("keeps code blocks as written, with their wikitext tags, imports and links", () => {
  const code = '```js\nimport { a } from "tiddly";\n\n\n\n<Button />\n[x](../intro.md)\n```';
  assert.equal(
    convert(`# T\n\n${code}\n\n1. Run\n\n   \`\`\`bash\n   import x\n   \`\`\`\n`),
    `# T\n\n${code}\n\n1. Run\n\n   \`\`\`bash\n   import x\n   \`\`\`\n`,
  );
  assert.equal(convert("Use `<$list>` here.\n"), "Use `<$list>` here.\n");
});

test("links to other docs go to their Markdown copies, and site links become absolute", () => {
  assert.equal(
    convert("[a](../intro.md) [b](../reference/plugins/index.md#x) [c](/download/) [d](https://x.org/y.md) [e](#z)\n"),
    "[a](https://tiddly.app/docs.md) [b](https://tiddly.app/docs/reference/plugins.md#x) [c](https://tiddly.app/download/) [d](https://x.org/y.md) [e](#z)\n",
  );
  assert.equal(
    convert('<a href="/examples/a.tid" download>Download</a>\n'),
    '<a href="https://tiddly.app/examples/a.tid" download>Download</a>\n',
  );
});

test("a live example becomes the JSX it runs", () => {
  assert.equal(
    convert('<KitPlayground number={1} code={"<Input\\n  id=\\"a\\" />"} />\n'),
    '```jsx\n<Input\n  id="a" />\n```\n',
  );
});

test("the plugin index becomes a list of links with their symbols", () => {
  const text = convert("<PluginIndex />\n", docs[2]);
  assert.match(text, /^- \[Calendar\]\(https:\/\/tiddly\.app\/docs\/reference\/plugins\/tiddly-calendar\.md\): `/m);
  assert.match(
    text,
    /^- \[Shell\]\(https:\/\/tiddly\.app\/docs\/reference\/plugin-api\/shell\.md\): `tiddly-header`, /m,
  );
});

test("each Markdown copy names its HTML page as canonical", () => {
  assert.equal(
    markdownHeaders("https://tiddly.app"),
    '/docs.md\n  Link: <https://tiddly.app/docs/>; rel="canonical"\n/docs/*.md\n  Link: <https://tiddly.app/docs/:splat/>; rel="canonical"\n',
  );
});
