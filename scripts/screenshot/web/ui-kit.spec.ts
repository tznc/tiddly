import { expect, test } from "@playwright/test";
import { capture } from "./capture";

test("ui-kit: a Field example renders live with the app's styles", async ({ page }, info) => {
  await page.goto("/docs/reference/ui-kit/field/");
  const preview = page.frameLocator('iframe[title="Example 1"]');
  const input = preview.getByLabel("Name");
  await expect(input).toBeVisible();
  await expect(preview.getByText("Shown in the sidebar.")).toBeVisible();
  expect(await input.evaluate((node) => getComputedStyle(node).borderTopWidth)).toBe("1px");
  await expect(page.getByText('h(kit.FieldLabel, { htmlFor: "name" }, "Name")')).toBeVisible();
  await page.getByRole("heading", { name: "Field", level: 1 }).scrollIntoViewIfNeeded();
  await capture(page, {
    name: `ui-kit-01-field-example-${info.project.name}`,
    expectations: [
      "A live example frame shows a Name label over a bordered text input with a muted description below it.",
      "Under the frame, an Edit example 1 box shows the JSX, followed by a Plugin JavaScript code block.",
    ],
  });
});

test("ui-kit: an invalid Field shows its error", async ({ page }, info) => {
  await page.goto("/docs/reference/ui-kit/field/");
  await page.locator('iframe[title="Example 2"]').scrollIntoViewIfNeeded();
  const preview = page.frameLocator('iframe[title="Example 2"]');
  await expect(preview.getByRole("alert")).toHaveText("Use lowercase letters, digits and dashes.");
  await expect(preview.getByLabel("Slug")).toHaveAttribute("aria-invalid", "true");
  await capture(page, {
    name: `ui-kit-02-field-invalid-${info.project.name}`,
    expectations: [
      "The Slug example shows a red-bordered input and a red error line: Use lowercase letters, digits and dashes.",
    ],
  });
});

test("ui-kit: editing an example re-renders the preview", async ({ page }, info) => {
  await page.goto("/docs/reference/ui-kit/input/");
  const editor = page.getByLabel("Edit example 1");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type('<Input aria-label="Edited" placeholder="Edited live" />');
  await expect(editor).toHaveValue('<Input aria-label="Edited" placeholder="Edited live" />');
  await expect(editor).toBeFocused();
  const preview = page.frameLocator('iframe[title="Example 1"]');
  await expect(preview.getByRole("textbox", { name: "Edited" })).toHaveAttribute("placeholder", "Edited live");
  await capture(page, {
    name: `ui-kit-03-input-edited-${info.project.name}`,
    expectations: [
      "The first Input example shows an input with the placeholder Edited live, matching the edited code below it.",
      "A Reset button stands at the right of the Edit example 1 bar.",
    ],
  });
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(preview.getByRole("textbox")).toHaveAttribute("placeholder", "Reading list");
  await expect(editor).toBeFocused();
  await expect(page.getByRole("button", { name: "Reset" })).toHaveCount(0);
});

test("ui-kit: code in the preview page's link never runs", async ({ page }) => {
  await page.goto(`/ui-kit-preview/#${new URLSearchParams({ code: "<p>Ran from the link</p>", theme: "light" })}`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Ran from the link")).toHaveCount(0);
});

test("ui-kit: an example cannot read the site's storage", async ({ page }) => {
  await page.goto("/docs/reference/ui-kit/input/");
  await page.evaluate(() => localStorage.setItem("session", "secret token"));
  await page.getByLabel("Edit example 1").fill(`function Read() {
  try { return <p>{localStorage.getItem("session")}</p>; } catch (error) { return <p>{error.name}</p>; }
}

render(<Read />);`);
  await expect(page.frameLocator('iframe[title="Example 1"]').getByText("SecurityError")).toBeVisible();
});

test("ui-kit: the callbacks guide validates, then saves to the wiki", async ({ page }, info) => {
  await page.goto("/docs/reference/ui-kit/callbacks/");
  await page.locator('iframe[title="Example 3"]').scrollIntoViewIfNeeded();
  const frame = page.frameLocator('iframe[title="Example 3"]');
  await frame.getByRole("button", { name: "Add to reading list" }).click();
  await expect(frame.getByRole("alert")).toHaveText("Enter a title.");
  await frame.getByLabel("New book").fill("Emma");
  await frame.getByRole("button", { name: "Add to reading list" }).click();
  await expect(frame.getByText("Reading list: Dune, Emma")).toBeVisible();
  await expect(frame.getByRole("alert")).toHaveCount(0);
  await capture(page, {
    name: `ui-kit-04-callbacks-saved-${info.project.name}`,
    expectations: [
      "The Add book example shows an empty New book input, an Add to reading list button and the line Reading list: Dune, Emma.",
    ],
  });
});

test("ui-kit: the composition guide builds a settings panel from molecules", async ({ page }, info) => {
  await page.goto("/docs/reference/ui-kit/composition/");
  await page.locator('iframe[title="Example 4"]').scrollIntoViewIfNeeded();
  const frame = page.frameLocator('iframe[title="Example 4"]');
  await expect(frame.getByRole("group", { name: "Shelf" })).toBeVisible();
  await expect(frame.getByRole("switch", { name: "Sync to other devices" })).toBeChecked();
  await frame.getByRole("button", { name: "Save" }).click();
  await expect(frame.getByText("Saved", { exact: true })).toBeVisible();
  await capture(page, {
    name: `ui-kit-05-composition-panel-${info.project.name}`,
    expectations: [
      "A Shelf form with a description, a Name input, a Sort by select and a Sync to other devices switch beside its label.",
      "A row with a Save button, a quieter Reset button and a Saved badge.",
    ],
  });
});

test("ui-kit: an input is as tall as the button beside it, whatever the root font size", async ({ page }, info) => {
  await page.goto("/docs/reference/ui-kit/composition/");
  await page.locator('iframe[title="Example 3"]').scrollIntoViewIfNeeded();
  const frame = page.frameLocator('iframe[title="Example 3"]');
  const rootFontSizes = { wiki: "13.5px", app: "16px" };
  for (const rem of Object.values(rootFontSizes)) {
    await frame.locator("html").evaluate((root, size) => root.style.setProperty("font-size", size), rem);
    for (const control of [frame.getByRole("textbox"), frame.getByRole("button")]) {
      const box = await control.boundingBox();
      expect(box?.height).toBeCloseTo(info.project.name === "phone" ? 44 : 32, 1);
    }
  }
});
