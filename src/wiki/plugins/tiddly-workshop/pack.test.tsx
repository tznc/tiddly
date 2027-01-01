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

const withKit = { modules: { titles: { "$:/plugins/tiddly-app-ui/kit.js": {} } } };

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
    const load = (title: string) => (title === "$:/plugins/tiddly-app-ui/kit.js" ? kit : { widget: Base });
    new Function("exports", "require", "$tw", module.text)(exports, load, withKit);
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
    expect(slugify("Café au lait")).toBe("cafe-au-lait");
    expect(slugify("读书")).toBe("plugin");
  });

  it("carries assets, applies CSS files, and drops the ones the user removed", () => {
    const logo = { name: "logo.png", type: "image/png", text: "iVBORw==" };
    const css = { name: "look.css", type: "text/css", text: ".counter{color:red}" };
    const first = buildWorkshopPack({ ...draft, assets: [logo, css] });
    expect(inner(first)["$:/plugins/user/counter/styles/look.css"].tags).toBe("$:/tags/Stylesheet");
    expect(readWorkshopPack(first)?.assets).toEqual([logo, css]);
    expect(readWorkshopPack(buildWorkshopPack({ ...draft, assets: [css] }, first))?.assets).toEqual([css]);
  });

  it("keeps tiddlers an agent added to the pack", () => {
    const first = buildWorkshopPack(draft);
    const tiddlers = { ...inner(first), "$:/plugins/user/counter/notes": { text: "from an agent" } };
    const next = buildWorkshopPack(draft, { ...first, text: JSON.stringify({ tiddlers }) });
    expect(inner(next)["$:/plugins/user/counter/notes"].text).toBe("from an agent");
  });

  it("keeps a stylesheet inside the plugin, whatever its braces do", () => {
    const styles = (text: string) =>
      inner(buildWorkshopPack({ ...draft, assets: [{ name: "a.css", type: "text/css", text }] }))[
        "$:/plugins/user/counter/styles/a.css"
      ].text;
    const scope = '@scope ([data-plugin-assets="$:/plugins/user/counter/assets/"]) {\n';
    expect(styles("* { display: none }")).toBe(`${scope}* { display: none }\n}`);
    expect(styles("p {} } * { display: none }")).toBe(`${scope}p {}  * { display: none }\n}`);
    expect(styles('p::before { content: "}" } /* } */')).toContain('content: "}" } /* } */');
    expect(styles("p { color: red")).toBe(`${scope}p { color: red}\n}`);
    expect(styles("p {} /* open")).toBe(`${scope}p {} /* open*/\n}`);
  });

  it("does nothing in a TiddlyWiki without the UI kit, and says why in a readme", () => {
    const pack = buildWorkshopPack(draft);
    const exports = {};
    const missing = (title: string) => {
      throw new Error(`Cannot find module ${title}`);
    };
    const { text } = inner(pack)["$:/plugins/user/counter/widget.js"];
    new Function("exports", "require", "$tw", text)(exports, missing, { modules: { titles: {} } });
    expect(exports).toEqual({});
    expect(pack.list).toBe("readme");
    expect(inner(pack)["$:/plugins/user/counter/readme"].text).toContain("Tiddly");
  });

  it("does not replace a readme that is already in the pack", () => {
    const first = buildWorkshopPack(draft);
    const tiddlers = { ...inner(first), "$:/plugins/user/counter/readme": { text: "Mine" } };
    const next = buildWorkshopPack(draft, { ...first, text: JSON.stringify({ tiddlers }) });
    expect(inner(next)["$:/plugins/user/counter/readme"].text).toBe("Mine");
  });

  it("turns each other exported component into a widget of its own", () => {
    const source = "export const Card = () => <i>card</i>;\nexport const limit = 3;\nexport default () => <Card />;";
    const { text } = inner(buildWorkshopPack({ ...draft, source }))["$:/plugins/user/counter/widget.js"];
    const exports = {};
    const load = (title: string) => (title === "$:/plugins/tiddly-app-ui/kit.js" ? kit : { widget: Base });
    new Function("exports", "require", "$tw", text)(exports, load, withKit);
    expect(Object.keys(exports)).toEqual(["user-counter", "user-counter.Card"]);
  });
});
