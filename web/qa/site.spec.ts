import { expect, test } from "@playwright/test";
import { capture } from "./capture";

test("home: the holding page", async ({ page }, info) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("A TiddlyWiki app for your notes folder");
  await expect(page.getByRole("link", { name: "Install Tiddly" })).toHaveAttribute("href", "/download/");
  await capture(page, {
    name: `home-01-hero-${info.project.name}`,
    expectations: [
      "The navbar shows the kitten icon and the lowercase tiddly wordmark.",
      "The h1, the sub-line and two buttons start on one left line; the primary button is plum.",
      "The ground is paper in light and night navy in dark, with no lavender ground.",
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
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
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
    await expect(page.getByRole("heading", { level: 3 })).toHaveText(["Windows", "Linux", "iOS", "Android"]);
    await capture(page, {
      name: `download-01-macos-${info.project.name}`,
      fullPage: true,
      expectations: [
        "The macOS frame is tagged Your system and has one plum button, Apple silicon; Intel is outlined.",
        "Windows, Linux, iOS and Android sit below in four outlined cards; file types are in DM Mono.",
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
    await expect(page.getByRole("heading", { level: 3 })).toHaveText(["macOS", "Windows", "iOS", "Android"]);
    await capture(page, {
      name: `download-02-linux-${info.project.name}`,
      expectations: [
        "The raised frame is Linux, with AppImage as the one plum button and the .deb and .rpm rows outlined.",
        "No text is clipped and nothing overflows the viewport sideways.",
      ],
    });
  });
});

test.describe("download: an iPhone visitor", () => {
  test.use({ userAgent: UA.iphone });

  test("download: iOS first", async ({ page }, info) => {
    await page.goto("/download/");
    await expect(page.getByRole("heading", { level: 2, name: "Download for iOS" })).toBeVisible();
    await expect(page.getByText("Your system")).toBeVisible();
    await expect(page.getByRole("link", { name: "App Store" })).toHaveAttribute("href", /apps\.apple\.com/);
    await capture(page, {
      name: `download-03-ios-${info.project.name}`,
      expectations: [
        "The raised frame is iOS, tagged Your system, with one plum App Store button and no file type.",
        "No text is clipped and nothing overflows the viewport sideways.",
      ],
    });
  });
});

test.describe("download: an Android visitor", () => {
  test.use({ userAgent: UA.android });

  test("download: Android first", async ({ page }, info) => {
    await page.goto("/download/");
    await expect(page.getByRole("heading", { level: 2, name: "Download for Android" })).toBeVisible();
    await expect(page.getByText("Your system")).toBeVisible();
    await expect(page.getByRole("link", { name: "APK file .apk" })).toHaveAttribute(
      "href",
      "https://github.com/tznc/tiddly/releases/latest/download/tiddly_0.1.0_universal.apk",
    );
    await capture(page, {
      name: `download-04-android-${info.project.name}`,
      expectations: [
        "The raised frame is Android, tagged Your system: Google Play is the one plum button, APK file is outlined.",
        "No text is clipped and nothing overflows the viewport sideways.",
      ],
    });
  });
});
