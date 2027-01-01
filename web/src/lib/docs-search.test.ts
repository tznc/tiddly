import { test } from "node:test";
import assert from "node:assert/strict";
import initSqlJs from "sql.js";
import { buildSearchDb, highlights, matchQuery, searchDocs } from "./docs-search.ts";

const SQL = await initSqlJs();
const open = (docs: Parameters<typeof buildSearchDb>[1]) => new SQL.Database(buildSearchDb(SQL, docs));

test("matchQuery quotes each word, so FTS operators and API punctuation are plain text", () => {
  assert.equal(matchQuery(" Recovery  key "), '"Recovery*" "key*"');
  assert.equal(matchQuery('field:review "OR" <$action-settodo/>'), '"field* review*" "OR*" "action* settodo*"');
  assert.equal(matchQuery(" $ "), "");
});

test("search matches every word by prefix and ranks titles first", () => {
  const db = open([
    { title: "Widgets", path: "/a/", description: "Use fields", body: "Tasks use $tiddler" },
    { title: "Tasks", path: "/b/", description: "API", body: "Pass $tiddler" },
  ]);
  const paths = (query: string) => searchDocs(db, query).map((d) => d.path);
  assert.deepEqual(paths("TASKS  $tidd"), ["/b/", "/a/"]);
  assert.deepEqual(paths("fields tasks"), ["/a/"]);
  assert.deepEqual(paths("tasks missing"), []);
  assert.deepEqual(paths(" "), []);
});

test("an excerpt marks its hits and leaves markup in the text alone", () => {
  const db = open([{ title: "Lists", path: "/l/", description: "", body: "Put <$list> in a note" }]);
  assert.deepEqual(highlights(searchDocs(db, "list")[0]!.excerpt), [
    { text: "Put <$", hit: false },
    { text: "list", hit: true },
    { text: "> in a note", hit: false },
  ]);
});
