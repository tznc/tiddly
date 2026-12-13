import { expect, test } from "@playwright/test";
import { capture } from "./capture";

test("home: the hero", async ({ page }, info) => {
  await page.goto("/");
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1).toHaveText("Your TiddlyWiki on every device");
  await expect(page.getByRole("list", { name: "Platforms" }).getByRole("listitem")).toHaveText([
    "macOS",
    "Windows",
    "Linux",
    "iOS",
    "Android",
  ]);
  await expect(page.getByText("Version 0.1")).toHaveCount(0);
  // The logo sits centred above the h1.
  const logo = page.getByRole("img", { name: "Tiddly", exact: true });
  const [l, h] = [await logo.boundingBox(), await h1.boundingBox()];
  expect(l!.y + l!.height).toBeLessThanOrEqual(h!.y);
  expect(Math.abs(l!.x + l!.width / 2 - (h!.x + h!.width / 2))).toBeLessThan(2);
  await expect(page.getByRole("link", { name: "Download Tiddly" })).toHaveAttribute("href", "/download/");
  await expect(page.getByRole("img", { name: /^The Tiddly phone app/ })).toBeVisible();
  // A phone shows the phone app alone. Wider screens show it over the desktop window.
  const desktop = page.getByRole("img", { name: /^The Tiddly window/ });
  await (info.project.name === "phone" ? expect(desktop).toBeHidden() : expect(desktop).toBeVisible());
  await capture(page, {
    name: `home-01-hero-${info.project.name}`,
    expectations: [
      "The kitten logo sits centred above the h1, with no version label.",
      "Under the sub-line: two buttons, then the five platforms in one muted row.",
      "The phone app overlaps the desktop window on wide screens and stands alone on a phone. Both fade out below.",
    ],
  });
});

test("home: the tour", async ({ page }, info) => {
  await page.goto("/");
  const tour = page.locator("#tour");
  // Lands where the #tour link lands, at the start of the pinned run.
  await page.evaluate(() => document.getElementById("tour")!.scrollIntoView());
  await expect(tour.getByRole("heading", { level: 2 })).toHaveText("How Tiddly keeps your notes");
  await expect(tour.getByRole("heading", { level: 3 })).toHaveText([
    "Saves every note as a file",
    "Finds any note from one search box",
    "Compares and restores versions",
  ]);
  await expect(tour.getByRole("img", { name: /^The wiki folder/ })).toBeVisible();
  await capture(page, {
    name: `home-02-tour-start-${info.project.name}`,
    expectations: [
      "The first chapter's figure shows the folder tree beside the source of Reading list.tid.",
      info.project.name === "desktop"
        ? "The first chapter is marked by a plum rule. The other two are faded."
        : "The chapters stack, each text above its figure.",
    ],
  });
  if (info.project.name !== "desktop") return;
  // Scroll to the end of the pinned run: the last chapter replaces the first.
  await page.evaluate(() => {
    const t = document.getElementById("tour")!;
    window.scrollTo(0, t.offsetTop + t.offsetHeight - window.innerHeight);
  });
  await expect(tour.getByRole("img", { name: /^A diff of the note/ })).toBeVisible();
  await expect(tour.getByRole("img", { name: /^The wiki folder/ })).toBeHidden();
  await capture(page, {
    name: "home-03-tour-end-desktop",
    expectations: [
      "The pinned block has not moved. The third chapter now has the plum rule.",
      "The diff shows one red and two green rows, and a Restore 8 Dec action.",
    ],
  });
});

test("docs: the overview page", async ({ page }, info) => {
  await page.goto("/docs/");
  await expect(page.getByRole("heading", { level: 1, name: "Tiddly" })).toBeVisible();
  await capture(page, {
    name: `docs-01-overview-${info.project.name}`,
    expectations: [
      "Headings are in Gabarito and body text in Figtree.",
      "The active sidebar item sits on the soft lavender row.",
    ],
  });
});

const UA = {
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
};

test.describe("download: a macOS visitor", () => {
  test.use({ userAgent: UA.mac });

  test("download: macOS first", async ({ page }, info) => {
    await page.goto("/download/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Download Tiddly");
    await expect(page.getByRole("heading", { level: 2, name: "Download for macOS" })).toBeVisible();
    await expect(page.getByText("Your system")).toBeVisible();
    await expect(page.getByRole("link", { name: "Apple silicon .dmg" })).toHaveAttribute(
      "href",
      "https://github.com/tznc/tiddly/releases/latest/download/tiddly_0.1.0_aarch64.dmg",
    );
    await expect(page.getByRole("heading", { level: 3 })).toHaveText(["Windows", "Linux"]);
    await capture(page, {
      name: `download-01-macos-${info.project.name}`,
      fullPage: true,
      expectations: [
        "The macOS frame is tagged Your system and has one plum button, Apple silicon; Intel is outlined.",
        "Windows and Linux sit below in two outlined cards, each file type in DM Mono on the right.",
        "The intro shows Version 0.1.0, the h1 in Gabarito and two underlined links.",
      ],
    });
  });
});

test.describe("download: a Linux visitor", () => {
  test.use({ userAgent: UA.linux });

  test("download: Linux first", async ({ page }, info) => {
    await page.goto("/download/");
    await expect(page.getByRole("heading", { level: 2, name: "Download for Linux" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 3 })).toHaveText(["macOS", "Windows"]);
    await capture(page, {
      name: `download-02-linux-${info.project.name}`,
      expectations: [
        "The raised frame is Linux, with AppImage as the one plum button and the .deb and .rpm rows outlined.",
        "No text is clipped and nothing overflows the viewport sideways.",
      ],
    });
  });
});
