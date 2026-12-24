import { describe, expect, it } from "vitest";
import { compileJsx } from "./compile";

describe("compileJsx", () => {
  it("compiles a component to JavaScript that renders with the UI kit's React", () => {
    const result = compileJsx(`import { Button } from "tiddly";
export default function Hello({ wiki }) {
  return <><Button>Hi</Button></>;
}`);
    if (!result.ok) throw new Error(result.message);
    expect(result.code).toContain("kit.React.createElement");
    expect(result.code).toContain("kit.React.Fragment");
    expect(result.code).not.toContain("<Button>");
  });

  it("reports the line of the unclosed tag", () => {
    const result = compileJsx("export default function Hello() {\n  return <b>\n}");
    expect(result).toMatchObject({ ok: false, line: 2 });
    expect(result.ok ? "" : result.message).not.toMatch(/\(\d+:\d+\)/);
  });

  it("asks for a default export", () => {
    const result = compileJsx("function Hello() { return <b>Hi</b>; }");
    expect(result).toMatchObject({
      ok: false,
      message: "Export your component: export default function MyPlugin() { … }",
    });
  });

  it("names an import the workshop does not provide", () => {
    const result = compileJsx('import _ from "lodash";\nexport default () => <b>{_.now()}</b>;');
    expect(result).toMatchObject({
      ok: false,
      line: 1,
      message: '"lodash" is not available. Import from "react" or "tiddly".',
    });
  });

  it("does not take an import written inside a string for a real one", () => {
    const result = compileJsx(`export default () => <b>{'import x from "lodash"'}</b>;`);
    expect(result.ok).toBe(true);
  });

  it("does not mistake an inherited object key for an import it provides", () => {
    expect(compileJsx('import x from "toString";\nexport default () => <b>{x}</b>;').ok).toBe(false);
  });

  it("rejects JavaScript the browser cannot parse, which the JSX compiler lets through", () => {
    expect(compileJsx("export default () => { let a = 1; let a = 2; return <b>{a}</b>; }").ok).toBe(false);
  });

  it("survives random edits: every result is an error with a message, or code that parses", () => {
    const source = `import { useState } from "react";
import { Button, Field } from "tiddly";
export default function Counter({ wiki, attributes }) {
  const [count, setCount] = useState(0);
  const books = wiki.filter(\`[tag[\${attributes.tag ?? "Book"}]]\`);
  return <><ul>{books.map((title) => <li key={title}>{title}</li>)}</ul>
    <Button onClick={() => setCount(count + 1)}>Clicked {count}</Button></>;
}`;
    const pieces = [
      "<",
      ">",
      "{",
      "}",
      "(",
      ")",
      "`",
      '"',
      "'",
      "/*",
      "//",
      "\\",
      "${",
      "=>",
      "import ",
      "export ",
      "\n",
      "\0",
      "💥",
    ];
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    const outcomes = { ok: 0, failed: 0 };
    for (let run = 0; run < 1500; run++) {
      let text = source;
      for (let edits = 1 + random(4); edits > 0; edits--) {
        const at = random(text.length);
        const insert = random(2) ? pieces[random(pieces.length)] : "";
        text = text.slice(0, at) + insert + text.slice(at + random(12));
      }
      const result = compileJsx(text);
      if (result.ok) {
        outcomes.ok++;
        expect(() => new Function("kit", "exports", "require", result.code), text).not.toThrow();
      } else {
        outcomes.failed++;
        expect(result.message, text).not.toBe("");
      }
    }
    expect(outcomes.ok).toBeGreaterThan(50);
    expect(outcomes.failed).toBeGreaterThan(50);
  });

  it("names both tags when they do not match", () => {
    expect(compileJsx("export default () => (\n  <h1>Hello</h2>\n);")).toMatchObject({
      ok: false,
      message: "<h1> from line 2 is closed by </h2>.",
      line: 2,
    });
    expect(compileJsx("export default () => <>Hello</b>;")).toMatchObject({ ok: false, line: 1 });
    expect(compileJsx("export default () => <a.b>x</a.c>;")).toMatchObject({ ok: false, line: 1 });
    expect(compileJsx('export default () => <a.b title="</b>"><><i>x</i ></></a.b>;').ok).toBe(true);
  });

  it.each([
    ["an empty value", "const A = () => {\n  const x = ;\n  return <p>a</p>;\n};\nexport default A;", 2],
    ["an unclosed list", "export default () => {\n  const list = [1, 2;\n  return <p>{list}</p>;\n};", 2],
    ["an unclosed condition", "export default () => {\n  if (true {\n    return null;\n  }\n  return <p>a</p>;\n};", 2],
    ["an unclosed tag around others", "export default () => (\n  <ul>\n    <li>One</li>\n);", 2],
    ["the second of two problems", "export default () => (\n  <ul>\n    <li>One</li>\n);\nconst x = ;", 2],
  ])("points at the line of %s in an arrow component", (_name, source, line) => {
    expect(compileJsx(source)).toMatchObject({ ok: false, line });
  });

  it("compiles TypeScript", () => {
    const source = `interface Props { attributes: Record<string, string> }
export default function Tag({ attributes }: Props) {
  const tag = attributes.tag as string;
  return <p>{tag}</p>;
}`;
    expect(compileJsx(source)).toMatchObject({ ok: true });
  });

  it("takes any way to export a default component", () => {
    for (const source of [
      'export { Button as default } from "tiddly";',
      'import { Button } from "tiddly";\nexport { Button as default };',
      "class Page {}\nexport default Page;",
    ]) {
      expect(compileJsx(source), source).toMatchObject({ ok: true });
    }
  });

  it("refuses require() of a package, and ignores one in a comment", () => {
    expect(compileJsx("// x = require('fs')\n/*\nrequire('fs') */\nexport default () => null;").ok).toBe(true);
    for (const code of ['require("$:/core/modules/utils/utils.js")', "require('fs')", 'import("fs")']) {
      expect(compileJsx(`export default () => null;\nconst x = ${code};`), code).toMatchObject({
        ok: false,
        line: 2,
        message: expect.stringContaining('is not available. Import from "react" or "tiddly".'),
      });
    }
  });
});
