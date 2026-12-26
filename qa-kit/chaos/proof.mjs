import { open } from "./drive.mjs";
const d = await open({ mode: process.argv[2] || "app" });
try {
  await d.add({ title: "Note", type: "text/x-markdown", text: "intro" });
  await d.openNote("Note");
  const t = await d.insertDrawing("Note");
  console.log("drawing", t);
  await d.edit("Note");
  await d.draw("rectangle");
  await d.waitSave(t, 1);
  await d.shot("proof-editor");
  await d.done();
  await d.synced();
  console.log("before reload", (await d.elements(t)).map((e) => e.type), JSON.stringify((await d.get("Note")).text));
  if (d.mode === "app") {
    await d.reload();
    await d.openNote("Note");
    await d.note("Note").locator(".tiddly-excalidraw-preview svg").waitFor();
    console.log("after reload", (await d.elements(t)).map((e) => e.type), d.disk().map((f) => f.file));
  }
  await d.shot("proof-after");
} catch (e) {
  console.log("FAIL", e.message);
  await d.shot("proof-fail");
} finally {
  console.log("errors", JSON.stringify(d.errors.map((e) => e.kind + ": " + e.text.slice(0, 200))));
  await d.close();
}
process.exit(0);
