import { test } from "node:test";
import assert from "node:assert/strict";
import { searchDocs } from "./docs-search.ts";

test("search preserves API punctuation, matches every word and ranks titles first", () => {
  const docs = [
    { title: "Widgets", path: "/a/", description: "Use fields", body: "Tasks use $tiddler" },
    { title: "Tasks", path: "/b/", description: "API", body: "Pass $tiddler" },
  ];
  assert.deepEqual(
    searchDocs(docs, " TASKS  $tiddler ").map((d) => d.path),
    ["/b/", "/a/"],
  );
  assert.equal(searchDocs(docs, "fields tasks")[0]?.path, "/a/");
  assert.deepEqual(searchDocs(docs, "tasks $field"), []);
  assert.deepEqual(searchDocs(docs, " "), []);
});
