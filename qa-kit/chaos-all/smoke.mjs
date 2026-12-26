// node smoke.mjs [plugin | plugin.action ...]: runs every action of a plugin (or the one named) once, each on the fixture, and prints what each did.
import { createBed } from "./lib.mjs";
import { ACTIONS } from "./actions.mjs";
import { run } from "./pairs.mjs";
const names = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const bed = await createBed({ tag: `smoke-${process.pid}` });
for (const arg of names.length ? names : Object.keys(ACTIONS).map((n) => n.slice(7))) {
  const [name, only] = arg.split(".");
  const plugin = `tiddly-${name}`;
  for (const action of only ? [only] : Object.keys(ACTIONS[plugin])) {
    const t = Date.now();
    const r = await run(bed, [{ phase: "s", plugin, action, seed: 11 }], { keepGoing: true }).catch((e) => ({ crash: e.message }));
    console.log(`${name}.${action} ${Math.round((Date.now() - t) / 1000)}s`, r.crash ?? (r.skipped.length ? "SKIP " + r.skipped : r.actionErrors.length ? "ACTERR " + r.actionErrors[0].error : r.failures.length ? "VIOL " + JSON.stringify(r.failures.flatMap((f) => f.violations).slice(0, 4)).slice(0, 700) : "ok"));
  }
}
await bed.close();
