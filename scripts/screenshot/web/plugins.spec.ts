import { expect, type Page, test } from "@playwright/test";
import { capture } from "./capture";

const TITLE = "$:/plugins/acme/hello";

const pack = (version: string) => ({
  title: TITLE,
  type: "application/json",
  "plugin-type": "plugin",
  name: "Hello",
  description: "Says hello",
  version,
  text: JSON.stringify({
    tiddlers: {
      [`${TITLE}/startup.js`]: {
        type: "application/javascript",
        "module-type": "startup",
        text: `exports.startup = () => { document.documentElement.dataset.hello = "${version}"; };`,
      },
    },
  }),
});

type TauriWindow = Window & {
  __TAURI_INTERNALS__: { invoke: (cmd: string, args: Record<string, unknown>) => Promise<unknown> };
};

const save = (page: Page, version: string) =>
  page.evaluate(async (fields) => {
    const { invoke } = (window as unknown as TauriWindow).__TAURI_INTERNALS__;
    await invoke("tw_put_tiddler", { title: fields.title, fields });
  }, pack(version));

const wiki = (page: Page) => page.frameLocator('iframe[src*="/app/wiki/"]');

const runningVersion = async (page: Page) => {
  await expect(wiki(page).getByText("Unsaved wiki").first()).toBeVisible({ timeout: 30_000 });
  return wiki(page).locator("html").getAttribute("data-hello");
};

const openSettings = async (page: Page) => {
  await wiki(page).getByRole("button", { name: "Settings" }).first().click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByText("Says hello")).toBeVisible();
  return settings;
};

const approve = async (page: Page) => {
  await (await openSettings(page)).getByRole("button", { name: "Review Hello" }).click();
  await page.getByRole("button", { name: "Approve and reload" }).click();
  await page.getByRole("dialog", { name: "Settings" }).getByRole("switch", { name: "Hello" }).waitFor();
  await page.keyboard.press("Escape");
};

test("plugins: a plugin runs only after the user approves it, as it was approved", async ({ page }, info) => {
  await page.goto("/try/");
  expect(await runningVersion(page)).toBeNull();
  await save(page, "1.0.0");
  await page.reload();
  expect(await runningVersion(page)).toBeNull();

  await approve(page);
  await expect.poll(() => runningVersion(page)).toBe("1.0.0");
  await page.reload();
  expect(await runningVersion(page)).toBe("1.0.0");

  await save(page, "2.0.0");
  await page.reload();
  expect(await runningVersion(page)).toBeNull();
  await approve(page);
  await expect.poll(() => runningVersion(page)).toBe("2.0.0");

  const settings = await openSettings(page);
  await settings.getByRole("switch", { name: "Hello" }).click();
  await expect.poll(() => runningVersion(page)).toBeNull();
  await page.reload();
  expect(await runningVersion(page)).toBeNull();
  await openSettings(page);
  await expect(settings.getByRole("switch", { name: "Hello" })).not.toBeChecked();
  await capture(page, {
    name: `plugins-01-off-${info.project.name}`,
    expectations: ['Settings > Plugins lists "Hello" under Installed plugins with its switch off.'],
  });
});

test("plugins: a plugin that freezes the start is off the next time", async ({ page, context }, info) => {
  test.setTimeout(90_000);
  await page.goto("/try/");
  await runningVersion(page);
  await page.evaluate(
    async (fields) => {
      const { invoke } = (window as unknown as TauriWindow).__TAURI_INTERNALS__;
      await invoke("tw_put_tiddler", { title: fields.title, fields });
    },
    {
      ...pack("1.0.0"),
      text: pack("1.0.0").text.replace("document.documentElement", "for (;;) document.documentElement"),
    },
  );
  await page.reload();
  await runningVersion(page);
  await (await openSettings(page)).getByRole("button", { name: "Review Hello" }).click();
  await page.getByRole("button", { name: "Approve and reload" }).click({ noWaitAfter: true });
  await new Promise((resolve) => setTimeout(resolve, 8_000));
  await page.close();

  const next = await context.newPage();
  await next.goto("/try/");
  await expect(next.getByText(/Safe mode/)).toBeVisible({ timeout: 30_000 });
  expect(await runningVersion(next)).toBeNull();
  await capture(next, {
    name: `plugins-02-safe-start-${info.project.name}`,
    expectations: ["A bar says that installed plugins are off, because one stopped the wiki from starting."],
  });
});
