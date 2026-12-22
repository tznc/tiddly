import { expect, test } from "@playwright/test";
import { capture } from "./capture";

// Every page draws text and controls from design/tokens.css (see design/README.md).
const PAGES = ["/", "/pricing/", "/download/", "/account/", "/search/", "/docs/", "/docs/authoring/first-plugin/"];

for (const path of PAGES) {
  test(`design system: ${path} has no off-token font, weight, grey or low contrast`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const drift = await page.evaluate(() => {
      const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const opaque = (c: string) => /^rgb\(/.test(c);
      const lum = (c: string) => {
        const [r, g, b] = rgb(c).map((v) =>
          v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
        );
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      // Infima's and Prism's default greys, which are colder than the paper and night grounds.
      const DEFAULT_GREYS = ["rgb(235, 237, 240)", "rgb(245, 246, 247)", "rgb(246, 248, 250)", "rgb(40, 42, 54)"];
      const found = new Set<string>();
      for (const el of document.querySelectorAll("body *")) {
        // Product pictures (role=img) show the app at a reduced size.
        if (!el.getBoundingClientRect().width || el.closest("svg, iframe, [role=img]")) continue;
        const style = getComputedStyle(el);
        const name = `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 24)}"`;
        if (DEFAULT_GREYS.includes(style.backgroundColor)) found.add(`grey ${style.backgroundColor}: ${name}`);
        if (![...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())) continue;
        if (!/Figtree|Gabarito|DM Mono/.test(style.fontFamily.split(",")[0]))
          found.add(`font ${style.fontFamily}: ${name}`);
        if (Number(style.fontWeight) > 600) found.add(`weight ${style.fontWeight}: ${name}`);
        let ground: Element | null = el;
        while (ground && getComputedStyle(ground).backgroundColor === "rgba(0, 0, 0, 0)") ground = ground.parentElement;
        const bg = ground ? getComputedStyle(ground).backgroundColor : "";
        if (opaque(bg) && opaque(style.color)) {
          const [hi, lo] = [lum(style.color), lum(bg)].sort((a, b) => b - a);
          const ratio = (hi + 0.05) / (lo + 0.05);
          if (ratio < (parseFloat(style.fontSize) >= 24 ? 3 : 4.5)) found.add(`contrast ${ratio.toFixed(1)}: ${name}`);
        }
      }
      return [...found];
    });
    expect(drift).toEqual([]);
  });
}

test("design system: code blocks and buttons on the site's palette", async ({ page }, info) => {
  await page.goto("/pricing/");
  await expect(page.getByRole("button", { name: "Choose Sync" })).toBeVisible();
  await capture(page, {
    name: `design-01-pricing-${info.project.name}`,
    expectations: [
      "Every button uses Figtree. The Free plan's Download button is a warm neutral in light and a night neutral in dark, not blue-grey.",
    ],
  });
  await page.goto("/docs/authoring/first-plugin/");
  const code = page.locator("pre").first();
  await expect(code).toBeVisible();
  await code.scrollIntoViewIfNeeded();
  await capture(page, {
    name: `design-02-code-${info.project.name}`,
    expectations: ["The code block sits on the recessed paper or night ground, and each token colour is easy to read."],
  });
});
