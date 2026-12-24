import { describe, expect, it } from "vitest";
import { compileJsx } from "./compile";
import { createTick, guardLoops, LOOP_LIMIT_MS } from "./loop-guard";

const run = (body: string, tick: () => void) =>
  new Function("workshopTick", guardLoops(body).replaceAll("window.__workshopTick", "workshopTick"))(tick);

describe("guardLoops", () => {
  it.each([
    ["while", "while (true) {}"],
    ["while without a body", "while (true);"],
    ["for", "for (;;) {}"],
    ["for without braces", "let n = 0; for (;;) n++"],
    ["do while", "do {} while (true);"],
    ["for of over an endless generator", "function* all() { while (true) yield 1; }\nfor (const n of all()) {}"],
    ["nested loops", "for (;;) for (;;) {}"],
    ["a labelled continue", "out: while (true) { while (true) continue out; }"],
  ])("stops an endless %s loop", (_name, body) => {
    let ticks = 0;
    const tick = () => {
      if (++ticks > 1000) throw new Error("stopped");
    };
    expect(() => run(body, tick)).toThrow("stopped");
  });

  it("does not change what an ordinary loop computes", () => {
    const body =
      "let sum = 0; for (const n of [1, 2, 3]) { if (n === 2) continue; sum += n; } do sum++; while (sum < 9); return sum;";
    expect(run(body, () => {})).toBe(9);
  });

  it("keeps lines where they were, so errors point at the user's code", () => {
    const source = "export default function A() {\n  while (x) {\n    y();\n  }\n  return <b>for (;;)</b>;\n}";
    const guarded = guardLoops(source);
    expect(guarded.split("\n")).toHaveLength(6);
    expect(guarded).toContain("<b>for (;;)</b>");
    expect(compileJsx(guarded).ok).toBe(true);
  });
});

describe("createTick", () => {
  it("stops one long task, but not many short ones", () => {
    let now = 0;
    let endTask = () => {};
    let stops = 0;
    const tick = createTick(
      () => now,
      (callback) => {
        endTask = callback;
      },
      () => stops++,
    );
    for (let task = 0; task < 5; task++) {
      tick();
      now += LOOP_LIMIT_MS - 1;
      expect(tick).not.toThrow();
      endTask();
    }
    tick();
    now += LOOP_LIMIT_MS + 1;
    expect(stops).toBe(0);
    expect(tick).toThrow("A loop ran for more than a second");
    expect(stops).toBe(1);
  });
});
