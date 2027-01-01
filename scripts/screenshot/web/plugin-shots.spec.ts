import { expect, test } from "@playwright/test";
import { FIRST_PARTY_PLUGINS } from "../../../src/wiki/plugins/registry";
import { capture } from "./capture";

test("plugin-shots: each plugin's reference page shows the plugin", async ({ page }, info) => {
  for (const { slug, name } of FIRST_PARTY_PLUGINS) {
    await page.goto(`/docs/reference/plugins/${slug}/`);
    const shot = page.getByRole("img", { name: `${name} in Tiddly`, exact: true });
    await expect(shot).toHaveCount(1);
    await expect.poll(() => shot.evaluate((img: HTMLImageElement) => img.naturalWidth), slug).toBeGreaterThan(0);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(wide, `${slug} overflow`).toBeLessThanOrEqual(0);
    if (slug !== "tiddly-graph" && slug !== "tiddly-calendar") continue;
    await capture(page, {
      name: `plugin-shots-01-${slug}-${info.project.name}`,
      expectations: ["The picture of the plugin is below the page's first sentence, in the page's theme."],
    });
  }
});
