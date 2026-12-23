import { describe, expect, it } from "vitest";
import { type Node, readNames } from "./names";

const FIXED = new Set(["document", "Function", "parent", "eval"]);

const lastUse = (code: string) => {
  const { walk, path, textOf } = readNames(code, () => {}, FIXED);
  let found: { path?: string; text: string | null } | undefined;
  walk(({ type, callee, arguments: given }: Node, _parent, scope) => {
    if (type !== "CallExpression" || callee!.name !== "use") return;
    found = { path: path(given![0], scope), text: textOf(given![0], scope) };
  });
  return found;
};

describe("readNames", () => {
  it.each([
    ["eval", "use(window.self.eval)"],
    ["eval", "const { eval: run } = globalThis; use(run)"],
    ["eval", 'const [run = eval] = []; const again = [run]; use(again["0"])'],
    ["eval", "let run; run ??= eval; use((0, run))"],
    ["eval", 'use(Reflect.get(window, "eval"))'],
    ["eval", "(function (w) { use(w.eval) })(this)"],
    ["eval", "(function () { use(this.eval) }).call(window)"],
    ["eval", "const run = (w) => use(w.eval); run(self)"],
    ["eval", "[window].forEach((w) => use(w.eval))"],
    ["eval", "view.root = window; use(view.root.eval)"],
    ["document.cookie", "use(node.ownerDocument.cookie)"],
    ["document.cookie", "use(frame.contentWindow?.document.cookie)"],
    ["Function", "use((() => {}).constructor)"],
    ["Function", "const { constructor: make } = () => {}; use(make)"],
    ["parent", "class A { x = () => 1 } use(A ? parent : 0)"],
    ["?", "use(window[name()])"],
    [undefined, "(function (window, eval) { use(window.eval) })({})"],
    [undefined, "function Demo() { use(this.eval) }"],
    [undefined, "for (const eval of list) use(eval)"],
  ])("leads to %s: %s", (path, code) => {
    expect(lastUse(code)?.path).toBe(path);
  });

  it.each([
    ["eval", 'const a = "ev"; use(a + `al`)'],
    ["eval", 'const parts = { a: "ev", b: ["al"] }; use(parts.a.concat(parts.b[0]))'],
    ["eval", 'use("lave".split("").reverse().join(""))'],
    ["eval", 'use(atob("ZXZhbA=="))'],
    ["eval", "use(String.fromCharCode(101, 118, 97, 108))"],
    [null, 'let a = "ev"; a += "al"; use(a)'],
    [null, 'const parts = ["ev"]; parts.push("al"); use(parts.join(""))'],
    [null, "for (let i = 0; i < 9; i++) use(i)"],
    [null, "use(1 + 2)"],
  ])("makes the text %s: %s", (text, code) => {
    expect(lastUse(code)?.text).toBe(text);
  });

  it("stops when `tick` throws, and on code that is not valid", () => {
    const stop = () => {
      throw new Error("out of time");
    };
    expect(() => readNames("a", stop, FIXED)).toThrow("out of time");
    expect(() => readNames("function (", () => {}, FIXED)).toThrow(SyntaxError);
  });
});
