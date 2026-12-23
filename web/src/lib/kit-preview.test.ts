import assert from "node:assert/strict";
import { test } from "node:test";
import {
  KIT_PREVIEW_PATH,
  KIT_PREVIEW_SANDBOX,
  createMemoryWiki,
  isHeightMessage,
  isShowMessage,
  kitPreviewHeaders,
  rendersItself,
} from "./kit-preview.ts";

test("the preview page is its own route", () => {
  assert.equal(KIT_PREVIEW_PATH, "/ui-kit-preview/");
});

test("the preview page runs its code on an opaque origin, framed by this site only", () => {
  assert.doesNotMatch(KIT_PREVIEW_SANDBOX, /allow-same-origin/);
  assert.equal(
    kitPreviewHeaders(["'sha256-abc='"]),
    "/ui-kit-preview/\n  Content-Security-Policy: sandbox allow-scripts allow-forms; " +
      "script-src 'self' 'unsafe-eval' 'sha256-abc='; frame-ancestors 'self'\n  X-Robots-Tag: noindex\n",
  );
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

test("examples reach the preview as show messages, not in its URL", () => {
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
