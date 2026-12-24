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

/* Runs like Hello, and also hangs or throws when told to. */
const breakable = (name: string) => {
  const title = `$:/plugins/acme/${name.toLowerCase()}`;
  const text = `exports.startup = () => {
    document.documentElement.dataset.${name.toLowerCase()} = "on";
    const fault = localStorage.getItem("fault-${name}");
    if (fault === "throw") throw new Error("${name} is broken");
    while (fault === "freeze") document.title = "${name}";
  };`;
  const module = { type: "application/javascript", "module-type": "startup", text };
  return { ...pack("1.0.0"), title, name, text: JSON.stringify({ tiddlers: { [`${title}/startup.js`]: module } }) };
};

test("plugins: only the plugin that stops the wiki goes off, and safe mode is the last resort", async ({
  page,
  context,
}, info) => {
  test.setTimeout(150_000);
  const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const isOn = (at: Page, name: string) => wiki(at).locator("html").getAttribute(`data-${name}`);
  const install = async (at: Page, name: string) => {
    await at.evaluate(async (fields) => {
      const { invoke } = (window as unknown as TauriWindow).__TAURI_INTERNALS__;
      await invoke("tw_put_tiddler", { title: fields.title, fields });
    }, breakable(name));
    await at.reload();
    await runningVersion(at);
    await wiki(at).getByRole("button", { name: "Settings" }).first().click();
    await at.getByRole("button", { name: `Review ${name}` }).click();
    await at.getByRole("button", { name: "Approve and reload" }).click({ noWaitAfter: true });
  };
  /* A page that hangs, then a new one, as after closing a frozen app. */
  const freeze = async (at: Page, name: string, start: () => Promise<unknown>) => {
    await at.evaluate((key) => localStorage.setItem(key, "freeze"), `fault-${name}`);
    await start().catch(() => undefined);
    await settle(8_000);
    await at.close();
    const next = await context.newPage();
    await next.goto("/try/");
    return next;
  };

  await page.goto("/try/");
  await runningVersion(page);
  await settle(3_500);
  await install(page, "Maps");
  await expect.poll(() => isOn(page, "maps")).toBe("on");
  await settle(5_000);

  const second = await freeze(page, "Clock", () => install(page, "Clock"));
  await expect(second.getByText("Clock stopped the wiki from starting, so it is off.")).toBeVisible({
    timeout: 30_000,
  });
  await runningVersion(second);
  expect([await isOn(second, "maps"), await isOn(second, "clock")]).toEqual(["on", null]);
  await capture(second, {
    name: `plugins-02-turned-off-${info.project.name}`,
    expectations: ["A bar says that Clock stopped the wiki from starting, so it is off."],
  });
  await settle(5_000);

  const third = await freeze(second, "Maps", () => second.reload({ timeout: 3_000 }));
  await expect(third.getByText(/Safe mode/)).toBeVisible({ timeout: 30_000 });
  await runningVersion(third);
  expect(await isOn(third, "maps")).toBeNull();
  await capture(third, {
    name: `plugins-03-safe-start-${info.project.name}`,
    expectations: ["A bar says that installed plugins are off, because one stopped the wiki from starting."],
  });

  await third.evaluate(() => localStorage.setItem("fault-Maps", "throw"));
  await third.getByRole("button", { name: "Restart normally" }).click();
  await expect(third.getByText("Maps stopped the wiki from starting, so it is off.")).toBeVisible({ timeout: 30_000 });
});
