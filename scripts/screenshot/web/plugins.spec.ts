import { expect, type Page, test } from "@playwright/test";
import { capture } from "./capture";

const TITLE = "$:/plugins/acme/hello";

const longList = Object.fromEntries(
  Array.from({ length: 12 }, (_, index) => [
    `${TITLE}/modules/a-long-name-that-has-to-wrap-${index}.js`,
    { type: "application/javascript", "module-type": "library", text: "exports.host = () => window.parent;" },
  ]),
);

const pack = (version: string) => ({
  title: TITLE,
  type: "application/json",
  "plugin-type": "plugin",
  name: "Hello",
  description: "Says hello",
  version,
  text: JSON.stringify({
    tiddlers: {
      ...longList,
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
