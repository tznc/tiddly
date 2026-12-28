import assert from "node:assert/strict";
import { test } from "node:test";
import { llmsTxt } from "./llms-txt.ts";

const docs = [
  {
    title: "Install Tiddly",
    permalink: "/docs/getting-started/installation/",
    description: "Install on every platform.",
  },
  { title: "Tiddly vs Obsidian", permalink: "/docs/compare/obsidian/", description: "Compare with Obsidian." },
  { title: "Sync", permalink: "/docs/service/sync/", description: "Keep a wiki on two devices." },
  { title: "Overview", permalink: "/docs/", description: "Start here." },
];

const text = llmsTxt({ siteUrl: "https://tiddly.app", tagline: "A TiddlyWiki app.", docs });

test("starts with an H1 and a one-line blockquote summary", () => {
  assert.match(text, /^# Tiddly\n\n> A TiddlyWiki app\.\n/);
});

test("lists the product pages with absolute links", () => {
  assert.match(text, /## Product\n\n- \[Download\]\(https:\/\/tiddly\.app\/download\/\): /);
  assert.match(text, /macOS, Windows and Linux\. The iOS and Android apps are in preview\./);
  assert.match(text, /- \[Pricing\]\(https:\/\/tiddly\.app\/pricing\/\): /);
});

test("groups docs by section, each link with its description", () => {
  assert.match(
    text,
    /## Get started\n\n- \[Overview\]\(https:\/\/tiddly\.app\/docs\.md\): Start here\.\n- \[Install Tiddly\]/,
  );
  assert.match(
    text,
    /## Hosted service\n\n- \[Sync\]\(https:\/\/tiddly\.app\/docs\/service\/sync\.md\): Keep a wiki on two devices\./,
  );
  assert.match(text, /## Comparisons\n\n- \[Tiddly vs Obsidian\]/);
});

test("puts sections in a fixed order", () => {
  const order = [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(order, ["Product", "Get started", "Hosted service", "Comparisons"]);
});

test("docs link to their Markdown copies, with or without a trailing slash", () => {
  const out = llmsTxt({
    siteUrl: "https://tiddly.app",
    tagline: "x",
    docs: [{ title: "Sync", permalink: "/docs/service/sync", description: "d" }],
  });
  assert.match(out, /\(https:\/\/tiddly\.app\/docs\/service\/sync\.md\)/);
});
