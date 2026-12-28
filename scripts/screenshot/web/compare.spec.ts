import { expect, test } from "@playwright/test";
import { capture } from "./capture";

const PAGES = [
  { slug: "tiddlydesktop", h1: "Tiddly vs TiddlyDesktop" },
  { slug: "obsidian", h1: "TiddlyWiki vs Obsidian: how Tiddly compares", link: "Tiddly vs Obsidian" },
  { slug: "logseq", h1: "Tiddly vs Logseq" },
  { slug: "notion", h1: "Tiddly vs Notion" },
  { slug: "joplin", h1: "Tiddly vs Joplin" },
  { slug: "trilium", h1: "Tiddly vs Trilium Notes" },
];

test("compare: the hub lists every comparison", async ({ page }, info) => {
  await page.goto("/docs/compare/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Compare Tiddly with other note apps");
  for (const { slug, h1, link } of PAGES) {
    await expect(page.locator(`article li a[href="/docs/compare/${slug}/"]`)).toContainText(link ?? h1);
  }
  await capture(page, {
    name: `compare-01-hub-${info.project.name}`,
    expectations: [
      "The hub's h1 reads 'Compare Tiddly with other note apps', then a list with one link per comparison page.",
    ],
  });
});

for (const { slug, h1 } of PAGES) {
  test(`compare: ${slug}`, async ({ page }, info) => {
    await page.goto(`/docs/compare/${slug}/`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(h1);
    await expect(page.getByRole("table").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Download Tiddly" })).toHaveAttribute("href", "/download/");
    await capture(page, {
      name: `compare-02-${slug}-${info.project.name}`,
      expectations: [
        `The h1 reads '${h1}', followed by an intro and the Summary table.`,
        "The table's columns fit the page, or scroll inside it on a phone, with no text clipped.",
      ],
    });
  });
}
