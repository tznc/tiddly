import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDocs, componentProps, parseDoc, toPluginJs } from "./docs.mjs";

test("splits a component doc into prose and jsx examples", () => {
  const doc = parseDoc("Intro line.\n\n```jsx\n<Input id=\"a\" />\n```\n\nAfter.\n");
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

test("lists only the props a kit component declares, not inherited HTML ones", () => {
  const props = componentProps("src/wiki/plugins/components/ui/field.tsx");
  assert.deepEqual(Object.keys(props.Field), ["orientation"]);
  assert.deepEqual(Object.keys(props.FieldError), ["errors"]);
  assert.deepEqual(Object.keys(props.FieldLabel), []);
  assert.match(props.FieldError.errors.description, /distinct message/);
});

test("the committed docs match their sources (run `npm run docs:ui-kit`)", async () => {
  const stale = (await buildDocs({ write: false })).filter((file) => !file.upToDate).map((file) => file.path);
  assert.deepEqual(stale, []);
});
