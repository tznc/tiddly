import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { changedUrls, INDEXNOW_KEY, submission } from "./indexnow.ts";

const docs = [
  { source: "@site/docs/advanced/index.md", permalink: "/docs/advanced/" },
  { source: "@site/docs/service/sync.md", permalink: "/docs/service/sync" },
];
const sitemap = `<urlset>${["/", "/pricing/", "/docs/advanced/", "/docs/service/sync/"]
  .map((p) => `<url><loc>https://tiddly.app${p}</loc></url>`)
  .join("")}</urlset>`;

test("maps changed docs and pages to their addresses, and other files to none", () => {
  const files = [
    "docs/service/sync.md",
    "src/pages/index.tsx",
    "src/pages/pricing.tsx",
    "src/pages/pricing.module.css",
  ];
  assert.deepEqual(changedUrls([...files, "src/lib/pricing.ts", "docs/gone.md"], docs, sitemap), [
    "https://tiddly.app/docs/service/sync/",
    "https://tiddly.app/",
    "https://tiddly.app/pricing/",
  ]);
});

test("leaves out pages that the sitemap leaves out", () => {
  assert.deepEqual(changedUrls(["src/pages/account.tsx"], docs, sitemap), []);
});

test("the key file that proves ownership holds the key", async () => {
  assert.match(INDEXNOW_KEY, /^[0-9a-f]{32}$/);
  const file = await readFile(new URL(`../../static/${INDEXNOW_KEY}.txt`, import.meta.url), "utf8");
  assert.equal(file.trim(), INDEXNOW_KEY);
  assert.deepEqual(submission(["https://tiddly.app/"]), {
    host: "tiddly.app",
    key: INDEXNOW_KEY,
    keyLocation: `https://tiddly.app/${INDEXNOW_KEY}.txt`,
    urlList: ["https://tiddly.app/"],
  });
});
