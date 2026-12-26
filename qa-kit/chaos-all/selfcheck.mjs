// node selfcheck.mjs: plants faults in the fixture wiki and shows that invariants.mjs reports each one.
import { createBed } from "./lib.mjs";
import { ACTIONS, context } from "./actions.mjs";
import { check, snapshot } from "./invariants.mjs";
import { run, shrink } from "./pairs.mjs";
const bed = await createBed({ tag: `self-${process.pid}` });
const faults = {
  lostNote: (c) => c.tw(() => $tw.wiki.deleteTiddler("Plain note")),
  changedField: (c) => c.tw(() => $tw.wiki.addTiddler(new $tw.Tiddler($tw.wiki.getTiddler("Tagged note"), { "my-field": "" }))),
  strayOverlay: (c) => c.tw(() => { const d = document.createElement("div"); d.setAttribute("style", "position:fixed;inset:0;z-index:9999"); document.body.appendChild(d); }),
  pageError: (c) => c.tw(() => { setTimeout(() => { throw new Error("planted"); }, 0); }),
  orphanSystem: (c) => c.tw(() => $tw.wiki.addTiddler({ title: "$:/planted", text: "x" })),
};
let missed = 0;
for (const [name, plant] of Object.entries(faults)) {
  await bed.reset();
  const c = context(bed, 1);
  const before = await snapshot(c);
  await plant(c);
  await bed.settle(1500);
  const found = await check(c, before, {});
  if (!found.length) missed++;
  console.log(name, found.length ? found.map((v) => v.id).join(",") : "NOT DETECTED");
}
// The runner and the minimiser: an action that loses a note, after two good ones, must shrink to itself.
ACTIONS["tiddly-trash"].planted = async (c) => { await c.tw(() => $tw.wiki.deleteTiddler("Plain note")); await c.wait(1500); return {}; };
const list = ["cmdk.openClose", "ui.themeTwice", "trash.planted"].map((x) => { const [p, action] = x.split("."); return { phase: "one", plugin: `tiddly-${p}`, action, seed: 5 }; });
const { failures } = await run(bed, list, { keepGoing: true });
const id = failures[0]?.violations[0].id;
const minimal = id ? (await shrink(bed, list.slice(0, failures[0].at + 1), id)).map((s) => s.action) : [];
if (minimal.join() !== "planted") missed++;
console.log("shrink", id, "->", minimal.join(" "));
await bed.close();
process.exit(missed ? 1 : 0);
