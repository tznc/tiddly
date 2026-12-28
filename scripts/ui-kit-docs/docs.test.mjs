import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildDocs,
  componentProps,
  parseDoc,
  renderComponent,
  renderGuide,
  toPluginJs,
  withDescription,
} from "./docs.mjs";

test("splits a component doc into prose and jsx examples", () => {
  const doc = parseDoc('Intro line.\n\n```jsx\n<Input id="a" />\n```\n\nAfter.\n');
  assert.deepEqual(doc, [
    { kind: "prose", text: "Intro line." },
    { kind: "example", code: '<Input id="a" />' },
    { kind: "prose", text: "After." },
  ]);
});

test("turns a jsx example into plugin JavaScript that runs without a build step", async () => {
  const js = await toPluginJs('<Button variant="ghost" onClick={save}>Save</Button>');
  assert.equal(js, 'h(kit.Button, { variant: "ghost", onClick: save }, "Save")');
});

test("a stateful example becomes plugin JavaScript that reads hooks from the kit and mounts on the widget's node", async () => {
  const js = await toPluginJs(
    "function Count() {\n  const [n, setN] = useState(0);\n  return <Button onClick={() => setN(n + 1)}>{n}</Button>;\n}\n\nrender(<Count />);",
  );
  assert.match(js, /const \[n, setN\] = kit\.React\.useState\(0\);/);
  assert.match(js, /return h\(kit\.Button, \{ onClick: \(\) => setN\(n \+ 1\) \}, n\);/);
  assert.match(js, /^kit\.mount\(node, h\(Count, null\)\);?$/m);
});

test("renders a guide page from its source, with live examples, after the overview", async () => {
  const { path, page, guide } = await renderGuide("1-callbacks.md");
  assert.equal(path, "web/docs/reference/ui-kit/callbacks.md");
  assert.match(page, /^sidebar_position: 1$/m);
  assert.match(page, /^# Callbacks and state$/m);
  assert.match(page, /<KitPlayground number=\{1\} code=\{/);
  assert.match(guide, /^## Callbacks and state$/m);
});

test("lists only the props a kit component declares, not inherited HTML ones", () => {
  const props = componentProps("src/components/field.tsx");
  assert.deepEqual(Object.keys(props.Field), ["orientation"]);
  assert.deepEqual(Object.keys(props.FieldError), ["errors"]);
  assert.deepEqual(Object.keys(props.FieldLabel), []);
  assert.match(props.FieldError.errors.description, /distinct message/);
});

test("renders each example as a live playground beside its plugin JavaScript", async () => {
  const { page } = await renderComponent("input");
  assert.match(page, /^import KitPlayground from '@site\/src\/components\/KitPlayground';$/m);
  assert.ok(
    page.includes(
      `<KitPlayground number={1} code={${JSON.stringify('<Input id="title" placeholder="Reading list" />')}} />`,
    ),
  );
  assert.ok(
    page.includes('```js title="Plugin JavaScript"\nh(kit.Input, { id: "title", placeholder: "Reading list" })\n```'),
  );
  assert.ok(!page.includes("```jsx"));
});

test("describes a page to search engines with its first sentence", () => {
  const page =
    "---\ntitle: Input\n---\n\n{/* Generated. */}\n\n# Input\n\nA [text](./a.md) field with its label and its error, see `kit.js`. More.\n";
  assert.equal(
    withDescription(page),
    page.replace(
      "title: Input\n",
      'title: Input\ndescription: "A text field with its label and its error, see kit.js."\n',
    ),
  );
});

test("adds sentences to a description that is too short for a search result", () => {
  const page =
    "---\ntitle: Input\n---\n\n# Input\n\nA one-line text control. Always label it: use a `Field`. A placeholder is not a label.\n";
  assert.match(withDescription(page), /^description: "A one-line text control\. Always label it: use a Field\."$/m);
});

test("puts each component's props one heading level below the page title", async () => {
  const { page } = await renderComponent("input");
  assert.deepEqual(page.match(/^#+ .+$/gm), ["# Input", "## `Input`"]);
});

test("the committed docs match their sources (run `npm run docs:ui-kit`)", async () => {
  const stale = (await buildDocs({ write: false })).filter((file) => !file.upToDate).map((file) => file.path);
  assert.deepEqual(stale, []);
});
