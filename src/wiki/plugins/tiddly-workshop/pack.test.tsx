import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { validatePack } from "../../template-src/plugin-validate";
import * as kit from "../tiddly-ui/kit";
import { buildWorkshopPack, readWorkshopPack, slugify } from "./pack";

const SOURCE = `import { useState } from "react";
import { Button } from "tiddly";

export default function Counter({ wiki }) {
  const [count, setCount] = useState(0);
  return (
    <div>
      <p>{wiki.filter("[tag[Book]]").join(", ")}</p>
      <Button onClick={() => setCount(count + 1)}>Clicked {count}</Button>
    </div>
  );
}`;
const draft = { slug: "counter", name: "Counter", description: "Counts.", source: SOURCE, sidebar: true, assets: [] };
const inner = (fields: Record<string, string>) =>
  (JSON.parse(fields.text) as { tiddlers: Record<string, Record<string, string>> }).tiddlers;

class Base {
  parentDomNode: Element | null = null;
  domNodes: Node[] = [];
  attributes = {};
  wiki = { filterTiddlers: (filter: string) => (filter === "[tag[Book]]" ? ["Dune", "Emma"] : []) };
  computeAttributes() {}
  execute() {}
}

describe("workshop packs", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("builds a user plugin pack that passes the plugin checks without risks", () => {
    const fields = buildWorkshopPack(draft);
    expect(fields).toMatchObject({ title: "$:/plugins/user/counter", name: "Counter", version: "0.0.1" });
    expect(validatePack(fields, ["link", "view"])).toEqual({ ok: true, errors: [], warnings: [], risks: [] });
  });

  it("runs: the packed module renders the component and stays interactive", () => {
    const module = inner(buildWorkshopPack(draft))["$:/plugins/user/counter/widget.js"];
    const exports: Record<string, new () => { render: (parent: Element, next: null) => void }> = {};
    const load = (title: string) => (title === "$:/plugins/tiddly-ui/kit.js" ? kit : { widget: Base });
    new Function("exports", "require", module.text)(exports, load);
    expect(Object.keys(exports)).toEqual(["user-counter"]);

    const widget = new exports["user-counter"]();
    act(() => widget.render(document.body, null));
    expect(document.body.textContent).toBe("Dune, EmmaClicked 0");
    act(() => document.querySelector("button")?.click());
    expect(document.body.textContent).toContain("Clicked 1");
  });

  it("keeps the JSX in the pack, so the workshop can open it again", () => {
    expect(readWorkshopPack(buildWorkshopPack(draft))).toEqual(draft);
  });

  it("removes the sidebar link when it is turned off, and bumps the version", () => {
    const first = buildWorkshopPack(draft);
    const next = buildWorkshopPack({ ...draft, sidebar: false }, first);
    expect(next.version).toBe("0.0.2");
    expect(readWorkshopPack(next)?.sidebar).toBe(false);
  });

  it("does not open packs that were not made in the workshop", () => {
    expect(readWorkshopPack({ title: "$:/plugins/user/other", text: '{"tiddlers":{}}' })).toBeNull();
    expect(readWorkshopPack({ title: "$:/plugins/user/broken", text: "{" })).toBeNull();
  });

  it("throws instead of packing source that does not compile", () => {
    expect(() => buildWorkshopPack({ ...draft, source: "export default () => <b>" })).toThrow();
  });

  it("makes a slug from any name", () => {
    expect(slugify("  Reading List! ")).toBe("reading-list");
    expect(slugify("读书")).toBe("plugin");
  });

  it("carries assets, applies CSS files, and drops the ones the user removed", () => {
    const logo = { name: "logo.png", type: "image/png", text: "iVBORw==" };
    const css = { name: "look.css", type: "text/css", text: ".counter{color:red}" };
    const first = buildWorkshopPack({ ...draft, assets: [logo, css] });
    expect(inner(first)["$:/plugins/user/counter/assets/look.css"].tags).toBe("$:/tags/Stylesheet");
    expect(readWorkshopPack(first)?.assets).toEqual([logo, css]);
    expect(readWorkshopPack(buildWorkshopPack({ ...draft, assets: [css] }, first))?.assets).toEqual([css]);
  });

  it("keeps tiddlers an agent added to the pack", () => {
    const first = buildWorkshopPack(draft);
    const tiddlers = { ...inner(first), "$:/plugins/user/counter/notes": { text: "from an agent" } };
    const next = buildWorkshopPack(draft, { ...first, text: JSON.stringify({ tiddlers }) });
    expect(inner(next)["$:/plugins/user/counter/notes"].text).toBe("from an agent");
  });
});
