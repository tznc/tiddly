import { expect, it, vi } from "vitest";
import { withWorkshop } from "../workshop-page";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const base64 = (text: string) => Buffer.from(text).toString("base64");

it.concurrent(
  "is absent while its preview feature is off",
  withWorkshop(
    async (qa) => {
      expect(await qa.page.getByRole("button", { name: "Workflows view" }).isVisible()).toBe(true);
      expect(await qa.page.getByRole("button", { name: "Workshop view" }).count()).toBe(0);
    },
    { tiddlers: [{ title: "$:/config/Plugins/Disabled/$:/plugins/tiddly-app-workshop", text: "yes" }] },
  ),
);

it.concurrent(
  "creates a plugin that runs at once against the sample notes, and nothing else",
  withWorkshop(
    async (qa) => {
      expect(await qa.page.getByRole("button", { name: "Create plugin" }).isDisabled()).toBe(true);
      await qa.create("Reading list");
      await qa.preview.getByRole("button", { name: "Dune" }).waitFor();
      expect(await qa.preview.getByRole("listitem").allInnerTexts()).toEqual(["Dune", "Emma"]);
      await qa.preview.getByLabel("Tag").fill("Task");
      await qa.preview.getByRole("button", { name: "Buy milk" }).click();
      await qa.console.getByText("Opens “Buy milk”").waitFor();
      await qa.shot("workshop-01-new-plugin", [
        "JSX code with coloured syntax is on the left and the running plugin on the right.",
        "The preview shows a tag field with 'Task' and one entry, 'Buy milk'.",
        "The console says that the plugin opens 'Buy milk', and shows no sync messages.",
      ]);
    },
    { tiddlers: [{ title: "Secret diary", tags: "Book" }] },
  ),
);

it.concurrent(
  "says why a name kept for the built-in plugins cannot be used",
  withWorkshop(async (qa) => {
    await qa.page.getByLabel("New plugin").fill("Tiddly App Graph");
    await qa.page.getByRole("button", { name: "Create plugin" }).click();
    await qa.page.getByRole("alert").getByText("reserved").waitFor();
    await qa.shot("workshop-reserved-name", [
      "The name 'Tiddly App Graph' is still in the field, and no editor opened.",
      "A red message under the field says that names starting with 'tiddly-app-' are reserved.",
    ]);
  }),
);

it.concurrent(
  "updates the preview while typing, and keeps the last working version on an error",
  withWorkshop(async (qa) => {
    await qa.create("Live");
    await qa.write("export default () => <h1>Hello</h1>;");
    await qa.preview.getByRole("heading", { name: "Hello" }).waitFor();
    await qa.editor.press("Control+Home");
    await qa.page.keyboard.type("const name = 'you';\n");
    await qa.write("const name = 'you';\nexport default () => <h1>Hello {name}</h1>;");
    await qa.preview.getByRole("heading", { name: "Hello you" }).waitFor();

    await qa.write("export default () => (\n  <h1>Hello</h2>\n);");
    await qa.page.getByRole("alert").getByText("Line 2").waitFor();
    expect(await qa.preview.getByRole("heading", { name: "Hello you" }).isVisible()).toBe(true);
    expect(await qa.page.locator(".tiddly-workshop-error-line").innerText()).toContain("</h2>");
    await qa.shot("workshop-02-error", [
      "Line 2 of the code is marked red and a message under the code names line 2.",
      "The preview still shows 'Hello you' and says it shows the last version that worked.",
    ]);

    await qa.write("export default () => <h1>Fixed</h1>;");
    await qa.preview.getByRole("heading", { name: "Fixed" }).waitFor();
    expect(await qa.page.getByRole("alert").count()).toBe(0);
  }),
);

it.concurrent(
  "shows logs, repeated logs and crashes in the console",
  withWorkshop(async (qa) => {
    await qa.create("Logs");
    await qa.write(`import { useState } from "react";
export default () => {
  const [bad, setBad] = useState(false);
  if (bad) throw new Error("No list to show");
  return <>
    <button onClick={() => console.log("clicked", { at: 1 })}>Log</button>
    <button onClick={() => console.warn("careful")}>Warn</button>
    <button onClick={() => Promise.reject(new Error("late failure"))}>Reject</button>
    <button onClick={() => missing.call()}>Break</button>
    <button onClick={() => setBad(true)}>Crash</button>
  </>;
};`);
    const press = (name: string) => qa.preview.getByRole("button", { name }).click();
    await press("Log");
    await press("Log");
    await qa.console.getByText('clicked {"at":1}').getByText("×2").waitFor();
    await press("Warn");
    await press("Reject");
    await qa.console.getByText("late failure").waitFor();
    await press("Break");
    await qa.console.getByText("missing is not defined").waitFor();
    await press("Crash");
    await qa.preview.getByText("This plugin stopped: No list to show").waitFor();
    await qa.console.getByText("No list to show").first().waitFor();
    await qa.shot("workshop-03-console", [
      "The console lists a log marked ×2, a warning and errors, with the errors in red.",
      "The preview says 'This plugin stopped: No list to show'.",
    ]);
    await qa.page.getByRole("button", { name: "Clear" }).click();
    expect(await qa.console.getByRole("listitem").count()).toBe(0);
  }),
);

it.concurrent(
  "adds dropped files, uses them live, and explains files it refuses",
  withWorkshop(async (qa) => {
    await qa.create("Files");
    await qa.write(
      `export default ({ assets }) => <>
  <h1>{assets["greeting.txt"]}</h1>
  <img alt="Dot" src={assets["dot.png"]} width="80" height="80" />
</>;`,
    );
    await qa.drop([
      { name: "dot.png", base64: PNG },
      { name: "greeting.txt", base64: base64("Hello from a file") },
      { name: "look.css", base64: base64("h1 { color: rgb(200, 0, 80); }") },
      { name: "setup.exe", base64: base64("MZ") },
    ]);
    await qa.preview.getByRole("heading", { name: "Hello from a file" }).waitFor();
    await qa.preview.locator("h1[style], h1").evaluate(
      (node) =>
        new Promise<void>((resolve) => {
          const check = () => (getComputedStyle(node).color === "rgb(200, 0, 80)" ? resolve() : setTimeout(check, 50));
          check();
        }),
    );
    const width = await qa.preview.getByAltText("Dot").evaluate((image) => (image as HTMLImageElement).naturalWidth);
    expect(width).toBe(1);
    await qa.page.getByRole("alert").getByText("setup.exe cannot be added").waitFor();
    await qa.shot("workshop-04-files", [
      "The Files tab lists dot.png, greeting.txt and look.css, with how to use each one.",
      "A red message says that setup.exe cannot be added and names the types that can.",
      "The preview shows a pink heading, 'Hello from a file', and a square image.",
    ]);

    await qa.page.evaluate(
      (files) => window.postMessage({ type: "tiddly:workshop-files", files }, "*"),
      [{ name: "from-desktop.csv", base64: base64("a,b") }],
    );
    await qa.page.getByText("from-desktop.csv", { exact: true }).waitFor();

    await qa.page.getByRole("button", { name: "Remove greeting.txt" }).click();
    await qa.preview.getByRole("heading", { name: "Hello from a file" }).waitFor({ state: "detached" });
    await qa.page.getByLabel("Files to add").setInputFiles({
      name: "greeting.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Hello from the button"),
    });
    await qa.preview.getByRole("heading", { name: "Hello from the button" }).waitFor();
  }),
);

it.concurrent(
  "runs against edited sample notes and resets what the plugin saved",
  withWorkshop(async (qa) => {
    await qa.create("Notes");
    await qa.write(`export default ({ wiki }) => <>
  <p>{wiki.filter("[tag[Film]sort[title]]").join(" and ")}</p>
  <button onClick={() => wiki.save({ title: "Solaris", tags: ["Film"] })}>Save</button>
</>;`);
    await qa.page.getByRole("button", { name: "Sample notes" }).click();
    await qa.page.getByRole("button", { name: "Add note" }).click();
    const note = qa.page.getByRole("group", { name: "Sample note 4" });
    await note.getByLabel("Title").fill("Alien");
    await note.getByLabel("Tags").fill("Film");
    await qa.preview.getByText("Alien").waitFor();
    await qa.preview.getByRole("button", { name: "Save" }).click();
    await qa.preview.getByText("Alien and Solaris").waitFor();
    await qa.console.getByText("Saved “Solaris”.").waitFor();
    await qa.shot("workshop-05-sample-notes", [
      "The Sample notes tab shows editable notes, the last one 'Alien' with the tag 'Film'.",
      "The preview shows 'Alien and Solaris' and the console says that 'Solaris' was saved.",
    ]);
    await qa.page.getByRole("button", { name: "Reset notes" }).click();
    await qa.preview.getByText("Solaris").waitFor({ state: "detached" });
    await qa.page.getByRole("button", { name: "Remove note Alien" }).click();
    await qa.preview.getByText("Alien").waitFor({ state: "detached" });
  }),
);

it.concurrent(
  "saves by itself, reopens where it was, and deletes after asking",
  withWorkshop(async (qa) => {
    await qa.create("Draft");
    await qa.write("export default () => <h1");
    await qa.page.getByRole("button", { name: "Settings" }).last().click();
    await qa.page.getByLabel("Name").fill("My draft");
    await qa.page.getByLabel("Description").fill("Half done");
    await qa.page.getByRole("switch", { name: "Show in the sidebar" }).click();
    await qa.page.getByRole("button", { name: "All plugins" }).click();
    expect(await qa.draft("draft")).toMatchObject({
      name: "My draft",
      description: "Half done",
      sidebar: false,
      source: "export default () => <h1",
    });
    await qa.shot("workshop-06-list", [
      "The list shows 'My draft', marked 'Draft', with the description 'Half done' and Edit and Delete buttons.",
      "A field to name a new plugin is above the list.",
    ]);
    await qa.page.getByRole("button", { name: "Edit My draft" }).click();
    expect(await qa.editor.innerText()).toContain("export default () => <h1");
    await qa.page.getByRole("button", { name: "All plugins" }).click();
    await qa.page.getByRole("button", { name: "Delete My draft" }).click();
    await qa.page.getByRole("button", { name: "Cancel" }).click();
    expect(await qa.draft("draft")).not.toBeNull();
    await qa.page.getByRole("button", { name: "Delete My draft" }).click();
    await qa.page.getByRole("button", { name: "Delete plugin" }).click();
    expect(await qa.draft("draft")).toBeNull();
    expect(await qa.page.getByRole("button", { name: "Edit My draft" }).count()).toBe(0);
  }),
);

it.concurrent(
  "saves a finished plugin, asks for its review, and offers updates after that",
  withWorkshop(async (qa) => {
    await qa.create("Reading list");
    await qa.page.getByRole("button", { name: "Turn on" }).click();
    await qa.page.getByRole("alert").getByText("Open this wiki in the Tiddly app to turn plugins on.").waitFor();

    await qa.shell();
    await qa.page.getByRole("button", { name: "Turn on" }).click();
    await vi.waitFor(async () => expect((await qa.shell()).reviews).toEqual(["$:/plugins/user/reading-list"]));
    const [pack] = (await qa.shell()).packs;
    expect(pack).toMatchObject({ name: "Reading list", "plugin-type": "plugin", version: "0.0.1" });

    await qa.approve();
    await qa.write("export default () => <h1>Two</h1>;");
    await qa.preview.getByRole("heading", { name: "Two" }).waitFor();
    await qa.shot("workshop-12-update", [
      "The top bar has an 'Update' button, and the preview shows the heading 'Two'.",
    ]);
    await qa.page.getByRole("button", { name: "Update" }).click();
    await vi.waitFor(async () =>
      expect((await qa.shell()).packs.map(({ version }) => version)).toEqual(["0.0.1", "0.0.2"]),
    );
    await qa.approve();
    await qa.page.getByRole("button", { name: "All plugins" }).click();
    await qa.page.getByRole("listitem").getByText("On", { exact: true }).waitFor();
    await qa.page.getByRole("button", { name: "Delete Reading list" }).click();
    await qa.page.getByRole("dialog").getByText("It is on. Notes that use it will stop showing it.").waitFor();
    await qa.shot("workshop-13-delete-on", [
      "The dialog warns that the plugin is on, and that notes that use it will stop showing it.",
      "Cancel is quiet text and 'Delete plugin' is outlined in red.",
      "Behind the dialog, the plugin in the list is marked 'On'.",
    ]);
    await qa.page.getByRole("button", { name: "Cancel" }).click();
    await qa.page.getByRole("button", { name: "Edit Reading list" }).click();
    await qa.page.getByText("On", { exact: true }).waitFor();
    expect(await qa.page.getByRole("button", { name: "Update" }).count()).toBe(0);

    await qa.write("export default () => <h1");
    await vi.waitFor(
      async () => expect(await qa.page.getByRole("button", { name: "Update" }).isDisabled()).toBe(true),
      5000,
    );
    await qa.page.getByText("Starting the preview…").waitFor({ state: "detached" });
    expect(await qa.console.getByRole("listitem").count()).toBe(0);
  }),
);

it.concurrent(
  "keeps the app's shortcuts for the command palette and a new note while the user writes code",
  withWorkshop(async (qa) => {
    await qa.create("Keys");
    await qa.editor.click();
    for (const key of ["Control", "Meta"]) {
      await qa.page.keyboard.press(`${key}+k`);
      await qa.page.getByRole("dialog").waitFor();
      await qa.page.keyboard.press("Escape");
      await qa.page.getByRole("dialog").waitFor({ state: "detached" });
      await qa.editor.click();
    }
    const source = (await qa.draft("keys"))?.source;
    const open = (await qa.titles("[list[$:/StoryList]]")).length;
    await qa.page.keyboard.press("Meta+n");
    await vi.waitFor(async () => expect(await qa.titles("[list[$:/StoryList]]")).toHaveLength(open + 1), 5000);
    expect((await qa.draft("keys"))?.source).toBe(source);
  }),
);

it.concurrent(
  "fits on a small phone",
  withWorkshop(async (qa) => {
    await qa.create("Reading list");
    await qa.page.setViewportSize({ width: 360, height: 780 });
    const workshop = qa.page.getByRole("region", { name: "Plugin workshop" });
    await workshop.getByRole("button", { name: "Settings" }).click();
    const toggle = workshop.getByRole("switch", { name: "Show in the sidebar" });
    await toggle.scrollIntoViewIfNeeded();
    await qa.shot("workshop-14-settings-phone", [
      "Nothing is cut off at the sides. The 'Show in the sidebar' switch is a wide pill, not a tall one.",
    ]);
    const box = await toggle.boundingBox();
    expect(box?.width).toBeGreaterThan(box?.height ?? 0);
    await qa.page.getByRole("button", { name: "All plugins" }).click();
    await qa.page.getByRole("listitem").getByText("Draft", { exact: true }).waitFor();
    await qa.shot("workshop-15-list-phone", [
      "The list marks 'Reading list' as 'Draft'. Its name and buttons fit on the screen.",
    ]);
    expect(await qa.page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    const buttons = workshop.getByRole("button");
    const heights = await buttons.evaluateAll((all) => all.map((button) => button.getBoundingClientRect().height));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
  }),
);

it.concurrent(
  "works on a phone and in dark mode",
  withWorkshop(
    async (qa) => {
      await qa.create("Dark");
      await qa.preview.getByRole("button", { name: "Dune" }).waitFor();
      expect(await qa.preview.locator("html").getAttribute("class")).toContain("dark");
      await qa.shot("workshop-07-dark", ["The editor, the preview and the console are all dark, with readable text."]);
      await qa.page.setViewportSize({ width: 390, height: 844 });
      expect(await qa.console.innerText()).not.toContain("$:/");
      await qa.shot("workshop-08-phone", [
        "The plugin's name is above the buttons, and each button is on one line.",
        "The code is above the preview, and neither is cut off at the side.",
        "The console is visible under the preview.",
      ]);
    },
    { width: 1440, dark: true },
  ),
);
