import { expect, test } from "@playwright/test";
import { existsSync } from "node:fs";
import { capture } from "./capture";
import { DISCORD_INVITE_URL } from "../../../web/src/discord";

test("home: the hero", async ({ page }, info) => {
  await page.goto("/");
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1).toHaveText("Your knowledge base in every app and on every device");
  await expect(page.getByRole("list", { name: "Platforms" }).getByRole("listitem")).toHaveText([
    "macOS",
    "Windows",
    "Linux",
    "iOS Preview",
    "Android Preview",
  ]);
  await expect(page.getByText("Version 0.1")).toHaveCount(0);
  await expect(h1).not.toContainText("TiddlyWiki");
  await expect(page.getByText(/built on TiddlyWiki, so it is fully programmable and fully customizable/)).toBeVisible();
  await expect(page.getByText(/fully Markdown compatible/).first()).toBeVisible();
  await expect(page.getByText(/Obsidian vault/).first()).toBeVisible();
  await expect(page.locator("main")).not.toContainText(".tid");
  await expect(page.locator('meta[name="description"]')).not.toHaveAttribute("content", /\.tid/);
  const logo = page.getByRole("img", { name: "Tiddly", exact: true });
  const [l, h] = [await logo.boundingBox(), await h1.boundingBox()];
  expect(l!.y + l!.height).toBeLessThanOrEqual(h!.y);
  expect(Math.abs(l!.x + l!.width / 2 - (h!.x + h!.width / 2))).toBeLessThan(2);
  await expect(page.getByRole("link", { name: "Download Tiddly" }).first()).toHaveAttribute("href", "/download/");
  await expect(page.getByRole("img", { name: /^The Tiddly phone app/ })).toBeVisible();
  await expect(page.getByRole("img", { name: /^The Tiddly window/ })).toBeVisible();
  const stage = page.getByTestId("hero-stage");
  await page.waitForFunction(() =>
    document
      .querySelector("[data-testid=hero-stage]")!
      .getAnimations({ subtree: true })
      .every((a) => a.playState === "finished"),
  );
  await expect(stage).toHaveCSS("mask-image", "none");
  for (const name of [/^The Tiddly window/, /^The Tiddly phone app/]) {
    const [s, b] = [await stage.boundingBox(), await page.getByRole("img", { name }).boundingBox()];
    expect(b!.y + b!.height).toBeLessThanOrEqual(s!.y + s!.height + 1);
    expect(b!.x).toBeGreaterThanOrEqual(0);
    expect(b!.x + b!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  await capture(page, {
    name: `home-01-hero-${info.project.name}`,
    expectations: [
      "The kitten logo sits centred above the h1, with no version label.",
      "The h1 reads as a knowledge base and fits without an orphaned word. The sub-line says Tiddly is built on TiddlyWiki, fully programmable and fully customizable, then says Tiddly is fully Markdown compatible and opens Obsidian vaults. Under it: two buttons, then the five platforms, iOS and Android each with a small Preview tag.",
      "The phone app overlaps the desktop window at every width, on a phone too. Both are shown whole, with no fade or clipped edge.",
    ],
  });
});

test("home: the demo video, when Deploy Web rendered it", async ({ page }, info) => {
  await page.goto("/");
  const video = page.locator("#demo video");
  if (!existsSync("build/video/demo.mp4")) {
    await expect(video).toHaveCount(0);
    return;
  }
  await video.scrollIntoViewIfNeeded();
  await expect(page.locator("#demo").getByRole("heading", { level: 2 })).toHaveText("See Tiddly at work");
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute("src", "/video/demo.mp4");
  await expect(video).toHaveAttribute("poster", "/video/demo-poster.jpg");
  expect(await video.evaluate((v: HTMLVideoElement) => v.muted && v.controls)).toBe(true);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.duration || 0)).toBeGreaterThan(55);
  expect((await page.request.get("/video/demo.mp4")).status()).toBe(200);
  await capture(page, {
    name: `home-02-demo-${info.project.name}`,
    expectations: [
      "Under the hero, a 'See Tiddly at work' heading over the demo video with its poster frame and play controls, not clipped.",
    ],
  });
});

test("home: the tour", async ({ page }, info) => {
  await page.goto("/");
  const tour = page.locator("#tour");
  await page.evaluate(() => document.getElementById("tour")!.scrollIntoView());
  await expect(tour.getByRole("heading", { level: 2 })).toHaveText("How Tiddly keeps your notes");
  await expect(tour.getByRole("heading", { level: 3 })).toHaveText([
    "Works with Markdown and Obsidian",
    "Finds any note from one search box",
    "Compares and restores versions",
  ]);
  await expect(tour.getByRole("img", { name: /^An Obsidian vault/ })).toBeVisible();
  await capture(page, {
    name: `home-02-tour-start-${info.project.name}`,
    expectations: [
      "The first chapter's figure shows an Obsidian vault tree beside the Markdown source of Reading list, with no line clipped.",
      info.project.name === "desktop"
        ? "The first chapter is marked by a plum rule. The other two are faded."
        : "The chapters stack, each text above its figure.",
    ],
  });
  if (info.project.name !== "desktop") return;
  await page.evaluate(() => {
    const t = document.getElementById("tour")!;
    window.scrollTo(0, t.offsetTop + t.offsetHeight - window.innerHeight);
  });
  await expect(tour.getByRole("img", { name: /^A diff of the note/ })).toBeVisible();
  await expect(tour.getByRole("img", { name: /^An Obsidian vault/ })).toBeHidden();
  await capture(page, {
    name: "home-03-tour-end-desktop",
    expectations: [
      "The pinned block has not moved. The third chapter now has the plum rule.",
      "The diff shows one red and two green rows, and a Restore 8 Dec action.",
    ],
  });
});

test("home: workflows, agents, questions and the close", async ({ page }, info) => {
  const show = (id: string) => page.evaluate((i) => document.getElementById(i)!.scrollIntoView(), id);
  await page.goto("/");

  await show("workflows");
  const wf = page.locator("#workflows");
  await expect(wf.getByRole("heading", { level: 2 })).toHaveText("Workflows saved as notes");
  await expect(wf.getByRole("img", { name: /^A workflow/ })).toBeVisible();
  await expect(wf.getByRole("button")).toHaveCount(0);
  await capture(page, {
    name: `home-04-workflows-${info.project.name}`,
    expectations: [
      "A trigger feeds the plum-ringed workflow tiddler, which fans out to three actions.",
      "No button sits over the diagram.",
    ],
  });

  await show("agents");
  const ag = page.locator("#agents");
  await expect(ag.getByRole("heading", { level: 2 })).toHaveText("Agents in a dock, beside your notes");
  await expect(ag.getByRole("list", { name: /^Agent command-line tools/ }).locator("code")).toHaveText([
    "claude",
    "codex",
  ]);
  await expect(ag.getByRole("img", { name: /^The agent dock/ })).toBeVisible();
  await expect(ag.getByText(/terminal|cursor/i)).toHaveCount(0);
  await capture(page, {
    name: `home-05-agents-${info.project.name}`,
    expectations: [
      "The figure shows a 'Week 50 summary' chat window beside the Agents dock, not a terminal.",
      "The dock lists two chats above the Orchestrator, whose reply says it opened 'Week 50 summary', with its input at the bottom.",
      "The copy says the orchestrator opens chats for you, and names Claude Code and Codex.",
    ],
  });

  await show("faq");
  await expect(page.locator("#faq dt")).toHaveCount(6);
  await expect(page.locator("#faq dt").nth(2)).toHaveText("Does Tiddly work with Markdown and Obsidian?");
  await expect(page.locator("#faq dt").first()).toHaveText("Which devices does Tiddly run on?");
  await capture(page, {
    name: `home-06-faq-${info.project.name}`,
    expectations: [
      "Six questions, the first naming desktop and mobile and the third Markdown and Obsidian, each split by a hairline.",
    ],
  });

  await show("get");
  const close = page.locator("#get");
  await expect(close.getByRole("heading", { level: 2 })).toHaveText("Get Tiddly on every device");
  await expect(close.getByRole("link", { name: "Download Tiddly" })).toHaveAttribute("href", "/download/");
  expect(DISCORD_INVITE_URL).toMatch(/^https:\/\/discord\.gg\/[A-Za-z0-9-]+$/);
  await expect(close.getByRole("link", { name: "Join the Discord" })).toHaveAttribute("href", DISCORD_INVITE_URL);
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Discord" })).toHaveAttribute(
    "href",
    DISCORD_INVITE_URL,
  );
  await capture(page, {
    name: `home-07-close-${info.project.name}`,
    expectations: [
      "The heading and the plum button, with a Join the Discord link beside or under it, sit above the tiddly wordmark, with no empty band between them.",
      "The wordmark is at most 208px, about a third of the content width, and is not clipped.",
    ],
  });
  await page.getByRole("contentinfo").scrollIntoViewIfNeeded();
  await capture(page, {
    name: `home-08-footer-${info.project.name}`,
    expectations: ["The footer's Project column lists GitHub then Discord, both with the external-link mark."],
  });
});

test("home: the workflow pulses run on screen, then stop within five seconds", async ({ page }) => {
  await page.goto("/");
  const diagram = page.locator("#workflows svg:visible");
  const pulses = () =>
    diagram.evaluate((svg) => {
      const box = svg.getBoundingClientRect();
      return Array.from(svg.querySelectorAll("circle"), (circle) => {
        const { x, y } = circle.getBoundingClientRect();
        return [Math.round(x - box.x), Math.round(y - box.y)];
      });
    });
  const before = await pulses();
  await page.waitForTimeout(1000);
  expect(await pulses(), "wait for the reader").toEqual(before);
  await diagram.scrollIntoViewIfNeeded();
  await expect.poll(pulses).not.toEqual(before);
  await page.waitForTimeout(5000);
  const after = await pulses();
  await page.waitForTimeout(1000);
  expect(await pulses(), "rest after five seconds").toEqual(after);
});

test("docs: the overview page", async ({ page }, info) => {
  await page.goto("/docs/");
  await expect(page.getByRole("heading", { level: 1, name: "Use your TiddlyWiki in Tiddly" })).toBeVisible();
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
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
};

test.describe("download: a macOS visitor", () => {
  test.use({ userAgent: UA.mac });

  test("download: macOS first", async ({ page }, info) => {
    await page.goto("/download/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Download Tiddly");
    await expect(page.getByRole("heading", { level: 2, name: "Download for macOS" })).toBeVisible();
    await expect(page.locator("main header")).not.toContainText(".tid");
    await expect(page.locator('meta[name="description"]')).not.toHaveAttribute("content", /\.tid/);
    await expect(page.getByText("Your system")).toBeVisible();
    await expect(page.getByRole("link", { name: "Apple silicon .dmg" })).toHaveAttribute(
      "href",
      /^https:\/\/github\.com\/tznc\/tiddly\/releases\/download\/v([\d.]+)\/tiddly_\1_aarch64\.dmg$/,
    );
    await expect(page.getByRole("heading", { level: 3 })).toHaveText(["Windows", "Linux", "iOS", "Android"]);
    await expect(page.locator("main").getByText("Preview", { exact: true })).toHaveCount(2);
    await capture(page, {
      name: `download-01-macos-${info.project.name}`,
      fullPage: true,
      expectations: [
        "The macOS frame is tagged Your system and has one plum button, Apple silicon; Intel is outlined.",
        "Windows, Linux, iOS and Android sit below in four outlined cards, iOS and Android with a muted Preview tag; file types are in DM Mono.",
        "The intro shows the newest published version, the h1 in Gabarito and two underlined links.",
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
    await expect(page.locator("main section").first().getByText("Preview", { exact: true })).toBeVisible();
    await expect(page.getByText("Your system")).toBeVisible();
    await expect(page.getByRole("link", { name: /App Store/ })).toHaveCount(0);
    await expect(page.locator('[aria-disabled="true"]', { hasText: "App Store" })).toContainText("Coming soon");
    await expect(page.getByText("Tiddly is not in the App Store yet.")).toBeVisible();
    await capture(page, {
      name: `download-03-ios-${info.project.name}`,
      expectations: [
        "The raised frame is iOS, tagged Preview beside its heading and Your system, with one greyed-out App Store button reading Coming soon and a line naming where Tiddly installs today.",
        "No text is clipped and nothing overflows the viewport sideways.",
      ],
    });
  });
});

test.describe("download: an Android visitor", () => {
  test.use({ userAgent: UA.android });

  test("download: Android first", async ({ page }, info) => {
    await page.goto("/download/");
    await expect(page.getByRole("link", { name: /Google Play/ })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 2, name: "Download for Android" })).toBeVisible();
    await expect(page.getByText("Your system")).toBeVisible();
    await expect(page.getByRole("link", { name: "APK file .apk" })).toHaveAttribute(
      "href",
      /^https:\/\/github\.com\/tznc\/tiddly\/releases\/download\/v([\d.]+)\/tiddly_\1_universal\.apk$/,
    );
    await capture(page, {
      name: `download-04-android-${info.project.name}`,
      expectations: [
        "The raised frame is Android, tagged Your system: APK file is the one plum button, Google Play below it is greyed out and reads Coming soon.",
        "No text is clipped and nothing overflows the viewport sideways.",
      ],
    });
  });
});

test("docs: find a widget and follow its plugin link", async ({ page }) => {
  await page.goto("/docs/");
  await page.locator("article").getByRole("link", { name: "built-in plugin API reference" }).click();
  const search = page.getByRole("searchbox", { name: "Filter plugins and symbols" });
  const results = page.getByRole("list", { name: "Plugin reference" });
  await search.fill("missing-widget-name");
  await expect(page.getByText("No matches.", { exact: false })).toBeVisible();
  await search.fill("<$action-settodo/>");
  await expect(results.getByRole("listitem")).toHaveCount(1);
  await results.getByRole("link", { name: "Tasks" }).click();
  await expect(page.getByRole("heading", { name: "action-settodo" })).toBeVisible();
});

test("docs: service guides keep publishing separate from private sharing", async ({ page }) => {
  await page.goto("/docs/");
  const article = page.locator("article");
  await article.getByRole("link", { name: "Compare sync, sharing and public hosting" }).click();
  await expect(page).toHaveURL(/\/docs\/service\/$/);
  await article.getByRole("link", { name: "Publish to the web", exact: true }).click();
  await expect(article).toContainText("Search engines may index it");
  await article.getByRole("link", { name: "private sharing" }).click();
  await expect(article.getByRole("heading", { level: 1 })).toHaveText("Share a private wiki");
});

test("docs: authoring paths and downloadable plugin", async ({ page }) => {
  await page.goto("/docs/authoring/");
  const article = page.locator("article");
  await article.getByRole("link", { name: "Package a reading queue" }).click();
  const link = article.getByRole("link", { name: "Download reading-queue.tid" });
  const example = await page.request.get((await link.getAttribute("href"))!);
  expect(example.ok()).toBe(true);
  expect(await example.text()).toContain("title: $:/plugins/user/reading-queue");
  await page.goto("/docs/reference/plugins/");
  await page
    .getByRole("list", { name: "Plugin reference" })
    .getByRole("link", { name: "action-cyclepriority", exact: true })
    .click();
  await expect(page).toHaveURL(/tiddly-org\/#action-cyclepriority$/);
  await expect(page.locator("#action-cyclepriority")).toBeVisible();
});

test("docs: search fields, service guides and widget names", async ({ page }) => {
  await page.goto("/search/");
  const query = page.getByRole("searchbox", { name: "Find a task, widget or field" });
  const matches = page.getByRole("list", { name: "Search results" });
  await query.fill("action-cyclepriority");
  await expect(matches.getByRole("link", { name: "Tasks plugin API for TiddlyWiki" })).toBeVisible();
  await query.fill("recovery key");
  await expect(matches.locator('a[href*="/docs/service/"]').first()).toBeVisible();
  await query.fill("no_matching_symbol");
  await expect(page.getByRole("status").filter({ hasText: "No results" })).toBeVisible();
  await query.fill("field:review");
  await matches.getByRole("link", { name: "Combine filter runs" }).click();
  await expect(page.locator("article h1")).toHaveText("Combine filter runs");
});

test("docs: follow a sync problem to recovery advice", async ({ page }) => {
  await page.goto("/docs/service/");
  const article = page.locator("article");
  await article.getByRole("link", { name: "Find a missing update" }).click();
  await expect(article).toContainText("Signing out removes the local sync secret key");
  await article.getByRole("link", { name: "status message" }).click();
  await expect(article).toContainText("update_required");
});

test("docs: download the full anchor lab from the author guide", async ({ page }) => {
  await page.goto("/docs/authoring/");
  const article = page.locator("article");
  await article.getByRole("link", { name: "Test all eight anchors" }).click();
  const link = article.getByRole("link", { name: "Download reading-anchors.tid" });
  const response = await page.request.get((await link.getAttribute("href"))!);
  expect(response.ok()).toBe(true);
  expect(await response.text()).toContain("$:/tags/tiddly/anchor/board-columns");
});

test("docs: shared tool symbols point to their own reference", async ({ page }) => {
  await page.goto("/docs/reference/plugins/");
  await page.getByRole("searchbox", { name: "Filter plugins and symbols" }).fill("plugin_preview");
  await page.getByRole("link", { name: "plugin_preview", exact: true }).click();
  await expect(page).toHaveURL(/agent-tools\/#preview-and-approval$/);
  await expect(page.locator("#preview-and-approval")).toBeVisible();
});

test.describe("docs: static navigation", () => {
  test.use({ javaScriptEnabled: false });

  test("reach an advanced guide in two links without JavaScript", async ({ page }) => {
    await page.goto("/");
    await page.locator("footer").getByRole("link", { name: "Advanced TiddlyWiki" }).click();
    await page.locator("article").getByRole("link", { name: "Filter runs", exact: true }).click();
    await expect(page.locator("article h1")).toHaveText("Combine filter runs");
    await expect(page.locator("article")).toContainText("Estuary, Reed bed, Sandbar");
  });
});

test("navbar: Pricing link and Download button", async ({ page }, info) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  if (info.project.name === "phone") {
    await nav.getByRole("button", { name: "Toggle navigation bar" }).click();
    const menu = page.locator(".navbar-sidebar");
    await expect(menu.getByRole("link", { name: "Pricing" })).toHaveAttribute("href", "/pricing/");
    await expect(menu.getByRole("link", { name: "Download" })).toHaveAttribute("href", "/download/");
  } else {
    await expect(nav.getByRole("link", { name: "Pricing" })).toHaveAttribute("href", "/pricing/");
    const download = nav.getByRole("link", { name: "Download", exact: true });
    await expect(download).toHaveAttribute("href", "/download/");
    expect(await download.evaluate((a) => getComputedStyle(a).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  }
  await capture(page, {
    name: `navbar-01-download-pricing-${info.project.name}`,
    expectations:
      info.project.name === "phone"
        ? ["The open navigation menu lists Pricing and Download among the links, plain and unclipped."]
        : [
            "The navbar's right side reads Search, Pricing, Download, GitHub.",
            "Download is a filled button in the action colour with legible text; Pricing is a plain link.",
          ],
  });
});

test("performance: small sized logos and preloaded fonts", async ({ page }) => {
  const images: number[] = [];
  page.on("response", async (r) => {
    if (r.request().resourceType() === "image" && /logo/.test(r.url())) images.push((await r.body()).length);
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const navLogo = page.locator(".navbar__logo img").first();
  await expect(navLogo).toHaveAttribute("width", "32");
  await expect(navLogo).toHaveAttribute("height", "32");
  await expect(page.locator('link[rel="preload"][as="font"][href*="gabarito-latin-wght-normal-"]')).toHaveCount(1);
  expect(images.length).toBeGreaterThan(0);
  expect(Math.max(...images), "largest logo in bytes").toBeLessThan(40_000);
});

test("home: heading levels do not skip", async ({ page }) => {
  await page.goto("/");
  const levels = await page.locator("h1, h2, h3, h4, h5, h6").evaluateAll((hs) => hs.map((h) => Number(h.tagName[1])));
  levels.forEach((level, i) => {
    if (i > 0) expect(level, `heading ${i} after h${levels[i - 1]}`).toBeLessThanOrEqual(levels[i - 1] + 1);
  });
});
