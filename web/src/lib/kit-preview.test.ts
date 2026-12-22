import assert from "node:assert/strict";
import { test } from "node:test";
import {
  KIT_PREVIEW_PATH,
  createMemoryWiki,
  decodePreview,
  encodePreview,
  isHeightMessage,
  isShowMessage,
  rendersItself,
} from "./kit-preview.ts";

test("the preview page is its own route", () => {
  assert.equal(KIT_PREVIEW_PATH, "/ui-kit-preview/");
});

test("an example and the colour mode round-trip through the preview URL hash", () => {
  const preview = { code: '<Field data-invalid>\n  <Input id="a#b" />\n</Field>', dark: true };
  const hash = encodePreview(preview);
  assert.match(hash, /^#/);
  assert.deepEqual(decodePreview(hash), preview);
});

test("an empty or broken hash previews nothing", () => {
  assert.deepEqual(decodePreview(""), { code: "", dark: false });
  assert.deepEqual(decodePreview("#%E0%A4%A"), { code: "", dark: false });
});

test("an example that defines components calls render itself", () => {
  assert.equal(rendersItself("<Input />"), false);
  assert.equal(rendersItself("function Form() {\n  return <Input />;\n}\n\nrender(<Form />);"), true);
});

test("only height messages from the preview resize the frame", () => {
  assert.equal(isHeightMessage({ type: "tiddly-ui-preview:height", height: 120 }), true);
  assert.equal(isHeightMessage({ type: "tiddly-ui-preview:height", height: "120" }), false);
  assert.equal(isHeightMessage(null), false);
});

test("edits reach the preview as show messages, not URL changes", () => {
  assert.equal(isShowMessage({ type: "tiddly-ui-preview:show", code: "<Input />", dark: false }), true);
  assert.equal(isShowMessage({ type: "tiddly-ui-preview:show", code: 1, dark: false }), false);
  assert.equal(isShowMessage({ type: "tiddly-ui-preview:height", height: 1 }), false);
});

test("examples save to an in-memory wiki that reads like $tw.wiki", () => {
  const wiki = createMemoryWiki({ "Reading list": "Dune" });
  assert.equal(wiki.getTiddlerText("Reading list"), "Dune");
  assert.equal(wiki.getTiddlerText("Missing", "none"), "none");
  wiki.setText("Reading list", "text", undefined, "Dune, Emma");
  assert.equal(wiki.getTiddlerText("Reading list"), "Dune, Emma");
});
