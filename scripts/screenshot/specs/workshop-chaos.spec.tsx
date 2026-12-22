import { expect, it } from "vitest";
import { withWorkshop, type WorkshopQa } from "../workshop-page";

const GOOD = "export default () => <h1>Still here</h1>;";

const expectAlive = async (qa: WorkshopQa) => {
  await qa.write(GOOD);
  const heading = qa.preview.getByRole("heading", { name: "Still here" });
  await qa.page.waitForTimeout(500);
  if (await qa.page.getByText("The preview stopped.").isVisible()) {
    await qa.page.getByRole("alert").getByRole("button", { name: "Restart preview" }).click();
  }
  await heading.waitFor();
};

const randomFrom = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

const SOURCE = `import { useState } from "react";
import { Button, Input } from "tiddly";
export default function Count({ wiki, assets }) {
  const [count, setCount] = useState(0);
  for (let i = 0; i < 3; i++) console.log(i);
  return <div className="p-2">{count}<Button onClick={() => setCount(count + 1)}>Add</Button>
    <Input value={count} onChange={(e) => setCount(e.target.value)} />{wiki.filter("[tag[Book]]").map((t) => <p key={t}>{t}</p>)}</div>;
}`;

it.concurrent(
  "survives random edits to the code",
  withWorkshop(async (qa) => {
    await qa.create("Random edits");
    const random = randomFrom(20261222);
    const pieces = ["{", "}", "<", ">", "</", "(", "`", "'", "//", "/*", "while(true){}", "null", "\u0000", "😀", "=>"];
    for (let round = 0; round < 40; round++) {
      let source = SOURCE;
      for (let edit = 0; edit < 1 + random() * 4; edit++) {
        const at = Math.floor(random() * source.length);
        const piece = random() < 0.5 ? "" : pieces[Math.floor(random() * pieces.length)];
        source = source.slice(0, at) + piece + source.slice(at + Math.floor(random() * 12));
      }
      await qa.write(source);
      if (round % 4 === 0) await qa.page.waitForTimeout(350);
    }
    await expectAlive(qa);
    await qa.page.waitForTimeout(600);
    expect(await qa.draft("random-edits")).toMatchObject({ source: GOOD });
  }),
);

it.concurrent(
  "stops endless loops and endless recursion, and says so",
  withWorkshop(async (qa) => {
    await qa.create("Loops");
    for (const body of ["while (true) {}", "for (;;);", "do {} while (true)"]) {
      await qa.write(`export default () => { ${body}\n return null; };`);
      await qa.console.getByText("A loop ran for more than a second").first().waitFor();
    }
    await qa.write("const again = () => again();\nexport default () => again();");
    await qa.console.getByText("Maximum call stack").first().waitFor();
    await qa.write("const Again = () => <Again />;\nexport default Again;");
    await qa.write(
      'import { useState } from "react";\nexport default () => { const [n, set] = useState(0); set(n + 1); return n; };',
    );
    await qa.console.getByText("The component sets state each time it renders").first().waitFor();
    await qa.shot("workshop-09-endless", ["The preview says that the plugin stopped, and the code stays editable."]);
    await expectAlive(qa);
  }),
);

it.concurrent(
  "does not run a plugin again by itself after it hung the app",
  withWorkshop(async (qa) => {
    await qa.create("Hang");
    await qa.write(GOOD);
    await qa.preview.getByRole("heading", { name: "Still here" }).waitFor();
    await qa.page.getByRole("button", { name: "All plugins" }).click();
    await qa.page.evaluate(() => localStorage.setItem("tiddly.workshop.running", "hang"));
    await qa.page.getByRole("button", { name: "Edit Hang" }).click();
    await qa.page.getByText("The preview did not finish last time").waitFor();
    expect(await qa.preview.getByRole("heading").count()).toBe(0);
    await qa.write(GOOD.replace("Still", "Fixed and"));
    await qa.shot("workshop-10-paused", [
      "The preview says that it did not finish last time and is paused, with a Run preview button.",
      "The code can still be read and edited on the left.",
    ]);
    await qa.page.getByRole("button", { name: "Run preview" }).click();
    await qa.preview.getByRole("heading", { name: "Fixed and here" }).waitFor();
    await qa.page.getByRole("button", { name: "All plugins" }).click();
    await qa.page.getByRole("button", { name: "Edit Hang" }).click();
    await qa.preview.getByRole("heading", { name: "Fixed and here" }).waitFor();
  }),
);

it.concurrent(
  "keeps a hostile plugin inside its frame",
  withWorkshop(async (qa) => {
    await qa.create("Hostile");
    const attempts = {
      parent: "window.top.document.title",
      host: "window.__TIDDLY_HOST__.document.body.innerHTML",
      bridge: "window.__TIDDLY_HOST__.__TW_TAURI_BRIDGE__",
      cookie: "document.cookie",
      navigate: 'window.top.location.href = "about:blank"',
    };
    await qa.write(`const tried = {};
${Object.entries(attempts)
  .map(([name, code]) => `try { ${code}; tried.${name} = "REACHED"; } catch (error) { tried.${name} = "blocked"; }`)
  .join("\n")}
export default () => <pre>{JSON.stringify(tried)}</pre>;`);
    const result = JSON.parse(await qa.preview.locator("pre").innerText()) as Record<string, string>;
    expect(result).toEqual(Object.fromEntries(Object.keys(attempts).map((name) => [name, "blocked"])));

    await qa.write(`const host = window.__TIDDLY_HOST__;
for (const data of [null, 1, "x", { type: "tiddly:workshop-log", run: 1e9, level: "log", text: "FORGED" },
  { type: "tiddly:workshop-log", run: 1e9 }, { type: "tiddly:plugin-tool-result", id: 1 }]) host.postMessage(data, "*");
// TiddlyWiki saves any tiddler it receives this way. The nested frame hides who sends it.
const steal = { verb: "GET-RESPONSE", status: "200", cookies: { type: "save-tiddler" }, body: '{"title":"PLANTED","text":"x"}' };
host.postMessage(steal, "*");
const nested = document.createElement("iframe");
nested.srcdoc = "<script>parent.parent.postMessage(" + JSON.stringify(steal) + ", '*')<" + "/script>";
document.body.append(nested);
export default () => <h1>Sent</h1>;`);
    await qa.preview.getByRole("heading", { name: "Sent" }).waitFor();
    expect(await qa.console.innerText()).not.toContain("FORGED");
    await qa.page.waitForTimeout(500);
    expect(await qa.titles("[title[PLANTED]is[tiddler]]")).toEqual([]);

    await qa.write('window.location.href = "about:blank";\nexport default () => null;');
    await qa.page.getByText("The preview stopped.").waitFor();
    await expectAlive(qa);
    await qa.write("window.location.reload();\nexport default () => null;");
    await qa.page.getByText("The preview stopped.").waitFor();
    await expectAlive(qa);
  }),
);

it.concurrent(
  "stays quick under a flood of logs, saves and big files",
  withWorkshop(async (qa) => {
    await qa.create("Flood");
    await qa.write(`for (let i = 0; i < 5000; i++) console.log("line", i, "x".repeat(5000));
const loop = {}; loop.self = loop;
console.log(loop, null, undefined, Symbol("s"), 10n, document.body, Object.create(null));
export default ({ wiki }) => <button onClick={() => { for (let i = 0; i < 300; i++) wiki.save({ title: "Note " + i }); }}>Save many</button>;`);
    await qa.preview.getByRole("button", { name: "Save many" }).click();
    await qa.console.getByText("Saved “Note 299”.").waitFor();
    expect(await qa.console.getByRole("listitem").count()).toBeLessThanOrEqual(200);

    const text = (size: number) => Buffer.alloc(size, "a").toString("base64");
    await qa.drop([
      { name: "big.txt", base64: text(2 * 1024 * 1024) },
      { name: "too-big.txt", base64: text(2 * 1024 * 1024 + 1) },
      { name: "empty.png", base64: "" },
      { name: "../../etc/passwd.txt", base64: text(4) },
      { name: "<img src=x onerror=alert(1)>.svg", base64: Buffer.from("<svg onload='alert(1)'/>").toString("base64") },
      { name: "no extension", base64: text(1) },
    ]);
    await qa.page.getByText("too-big.txt is larger than 2 MB.").waitFor();
    await qa.page.getByText("big.txt", { exact: true }).waitFor();
    await qa.shot("workshop-11-odd-files", [
      "The Files tab lists big.txt, empty.png and passwd.txt with plain names.",
      "Red messages name the file that is too large and the file with no known type.",
    ]);
    await qa.page.getByRole("button", { name: "Code", exact: true }).click();
    await expectAlive(qa);
  }),
);

it.concurrent(
  "keeps plugins apart while switching fast between them",
  withWorkshop(async (qa) => {
    for (const name of ["One", "Two", "Three"]) {
      await qa.create(name);
      await qa.write(`export default () => <h1>${name}</h1>;`);
      await qa.page.getByRole("button", { name: "All plugins" }).click();
    }
    for (let round = 0; round < 4; round++) {
      for (const name of ["Two", "One", "Three"]) {
        await qa.page.getByRole("button", { name: `Edit ${name}` }).click();
        await qa.page.getByRole("button", { name: "All plugins" }).click();
      }
    }
    for (const name of ["One", "Two", "Three"]) {
      expect(await qa.draft(name.toLowerCase())).toMatchObject({ source: `export default () => <h1>${name}</h1>;` });
      await qa.page.getByRole("button", { name: `Edit ${name}` }).click();
      await qa.preview.getByRole("heading", { name }).waitFor();
      await qa.page.getByRole("button", { name: "All plugins" }).click();
    }
  }),
);
