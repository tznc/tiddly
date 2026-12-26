// node pairs.mjs <pair>... [--seed=N] [--steps=N] [--log=file] [--no-min] [--only-action=plugin.name]
//   pair: two short plugin names, "trash+calendar". "trash+trash" tests one plugin alone. "all" = every pair.
// Phases: A, B, mixed, then B, A. Invariants after each step; a real reload at the end of each phase.
// One JSON line per pair is appended to the log (default out/pairs.jsonl); each step goes to out/progress.log.
// --shrink-seconds=N caps the minimising (default 240). Exit code 1 if any pair failed. A step takes 15-30 s on this machine; --steps=1 is 6 steps a pair.
import { appendFileSync, mkdirSync } from "node:fs";
import { createBed, R } from "./lib.mjs";
import { ACTIONS, context, rng } from "./actions.mjs";
import { check, listenerDiff, listenersAtRest, reloadDiff, snapshot } from "./invariants.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? fallback;
const seed = Number(opt("seed", 1));
const steps = Number(opt("steps", 3)); // per plugin per phase
const log = opt("log", `${R}out/pairs.jsonl`);
const minimise = !args.includes("--no-min");
const NAMES = Object.keys(ACTIONS).map((n) => n.replace("tiddly-", ""));
let pairs = args.filter((a) => !a.startsWith("--"));
if (pairs[0] === "all") pairs = NAMES.flatMap((a, i) => NAMES.slice(i + 1).map((b) => `${a}+${b}`));

const STEP_LIMIT = Number(opt("step-limit", 240)) * 1000;

const hash = (s) => [...s].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) | 0, 7);

/** The step list is fixed by pair and seed, so a failing run replays. Each step carries its own seed. */
export const plan = (pair) => {
  const [a, b] = pair.split("+").map((n) => `tiddly-${n}`);
  for (const p of [a, b]) if (!ACTIONS[p]) throw new Error(`unknown plugin ${p}; known: ${NAMES.join(" ")}`);
  const rand = rng(seed ^ hash(pair));
  const step = (plugin, phase) => { const names = Object.keys(ACTIONS[plugin]); return { phase, plugin, action: names[Math.floor(rand() * names.length)], seed: Math.floor(rand() * 1e9) }; };
  const block = (p, phase) => Array.from({ length: steps }, () => step(p, phase));
  return [...block(a, "A"), ...block(b, "B"), ...Array.from({ length: steps * 2 }, () => step(rand() < 0.5 ? a : b, "mixed")), ...block(b, "B2"), ...block(a, "A2")];
};

const short = (s) => `${s.plugin.replace("tiddly-", "")}.${s.action}:${s.seed}`;

/** Runs steps on a fresh wiki. Stops at the first failing step unless told to go on. */
const runOnce = async (bed, list, { stopAt, keepGoing = false } = {}) => {
  await bed.reset();
  const base = context(bed, 0);
  const atRest = await listenersAtRest(base);
  const failures = [], done = [], skipped = [], actionErrors = [];
  const seen = new Set();
  let watchdog;
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    appendFileSync(`${R}out/progress.log`, `${new Date().toISOString()} ${process.pid} step ${i + 1}/${list.length} ${s.phase} ${short(s)}\n`);
    // a step that hangs (a dead or starved renderer) must not hang the run
    clearTimeout(watchdog);
    watchdog = setTimeout(() => bed.kill(), STEP_LIMIT);
    const c = context(bed, s.seed);
    const before = await snapshot(c);
    let allow, broke;
    try { allow = await ACTIONS[s.plugin][s.action](c); }
    catch (e) { broke = e.message.split("\n").slice(0, 4).join(" | ").slice(0, 300); allow = {}; }
    if (bed.crashed) throw new Error(`page crashed during ${short(s)}`);
    if (allow.skip) { skipped.push(`${short(s)} (${allow.skip})`); continue; }
    done.push(short(s));
    if (broke) {
      // The action could not finish (element missing, covered, timed out). Reported apart; data is not judged.
      const shot = `${R}out/err-${s.plugin}-${s.action}-${s.seed}.png`;
      await c.p.screenshot({ path: shot }).catch(() => {});
      actionErrors.push({ step: short(s), phase: s.phase, error: broke, shot, problems: bed.problems.splice(0) });
      await c.p.keyboard.press("Escape").catch(() => {});
      await bed.reload().catch(() => {});
      continue;
    }
    let found;
    try { found = await check(c, before, allow); }
    catch (e) { found = [{ id: "bed-error", text: e.message.slice(0, 300) }]; }
    if (bed.crashed) throw new Error(`page crashed during ${short(s)}`);
    if (i === list.length - 1 || list[i + 1].phase !== s.phase) {
      found.push(...(await reloadDiff(c)));
    }
    // One report per kind of failure: a lasting fault would otherwise repeat on each later step.
    const fresh = found.filter((v) => !seen.has(v.id + v.text));
    for (const v of fresh) seen.add(v.id + v.text);
    if (fresh.length) {
      const shot = `${R}out/fail-${s.plugin}-${s.action}-${s.seed}.png`;
      await c.p.screenshot({ path: shot }).catch(() => {});
      failures.push({ at: i, step: short(s), phase: s.phase, shot, violations: fresh });
      if (stopAt ? fresh.some((v) => v.id === stopAt) : !keepGoing) break;
    }
  }
  clearTimeout(watchdog);
  if (!stopAt) {
    const left = listenerDiff(atRest, await listenersAtRest(context(bed, 0)));
    if (left.length) failures.push({ at: list.length, step: "end", violations: left });
  }
  return { failures, done, skipped, actionErrors };
};

/**
 * runOnce, started again if the renderer dies: on this shared machine the kernel kills Chromium for lack of memory
 * (dmesg "Killed process ... chrome-headless"). Three crashes in a row are reported: then suspect the app.
 */
export const run = async (bed, list, options) => {
  for (let tries = 1; ; tries++) {
    try { return await runOnce(bed, list, options); }
    catch (e) { if (!bed.crashed || tries >= 3) throw e; await new Promise((r) => setTimeout(r, 15000)); }
  }
};

/** Shortest list that still gives the same kind of violation: drop steps while it does. */
export const shrink = async (bed, list, id, budget = 12, until = Date.now() + Number(opt("shrink-seconds", 240)) * 1000) => {
  let best = list;
  for (let chunk = Math.ceil(best.length / 2); chunk >= 1 && budget > 0; chunk >>= 1) {
    for (let i = 0; i < best.length - 1 && budget > 0 && Date.now() < until; ) {
      const trial = [...best.slice(0, i), ...best.slice(Math.min(i + chunk, best.length - 1))];
      budget--;
      const { failures } = await run(bed, trial, { stopAt: id });
      if (failures.some((f) => f.violations.some((v) => v.id === id))) best = trial; else i += chunk;
    }
  }
  return best;
};

if (import.meta.url === `file://${process.argv[1]}`) {
  mkdirSync(`${R}out`, { recursive: true });
  const bed = await createBed({ tag: `pairs-${process.pid}` });
  let failed = 0;
  try {
    for (const pair of pairs) {
      const started = Date.now();
      let line;
      try {
        const only = opt("only-action");
        const list = only ? only.split(",").map((x, i) => { const [p, a] = x.split(/[.:]/); return { phase: "one", plugin: `tiddly-${p}`, action: a, seed: Number(x.split(":")[1] ?? seed + i) }; }) : plan(pair);
        const r = await run(bed, list, { keepGoing: true });
        const ids = [...new Set(r.failures.flatMap((f) => f.violations.map((v) => v.id)))];
        let minimal;
        const first = r.failures.find((f) => f.at < list.length);
        if (first && minimise) minimal = (await shrink(bed, list.slice(0, first.at + 1), first.violations[0].id)).map(short);
        line = { pair, seed, steps, ok: !r.failures.length && !r.actionErrors.length, ran: r.done.length, ids, minimal, minimalFor: minimal && first.violations[0].id, failures: r.failures, actionErrors: r.actionErrors, skipped: r.skipped, done: r.done, seconds: Math.round((Date.now() - started) / 1000) };
      } catch (e) {
        line = { pair, seed, ok: false, bedError: String(e.stack ?? e).slice(0, 800) };
      }
      if (!line.ok) failed++;
      appendFileSync(log, JSON.stringify(line) + "\n");
      console.log(`${pair} seed=${seed} ${line.ok ? "ok" : "FAIL"} ran=${line.ran} ids=${line.ids} actionErrors=${line.actionErrors?.length} ${line.seconds ?? ""}s ${line.bedError ?? ""}`);
    }
  } finally {
    await bed.close();
  }
  process.exit(failed ? 1 : 0);
}
