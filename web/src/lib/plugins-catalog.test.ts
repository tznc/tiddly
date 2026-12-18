import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  catalogEntry,
  lockProblems,
  nextLock,
  rawUrl,
} from "./plugins-catalog.ts";

const source = {
  id: "acme",
  name: "Acme",
  org: "acme",
  repo: "tw-plugins",
  branch: "main",
  files: ["dist/notes.json"],
};
const commit = "a".repeat(40);
const pack = (fields: Record<string, string>) => JSON.stringify([fields]);

test("rawUrl pins the file to the commit", () => {
  assert.equal(
    rawUrl(source, commit, "dist/notes.json"),
    `https://raw.githubusercontent.com/acme/tw-plugins/${commit}/dist/notes.json`,
  );
});

test("catalogEntry hashes the exact bytes and reads the plugin fields", () => {
  const text = pack({
    title: "$:/plugins/acme/notes",
    "plugin-type": "plugin",
    name: "Notes",
    description: "Quick notes",
    version: "1.2.0",
    text: "{}",
  });
  const entry = catalogEntry(source, commit, "dist/notes.json", text);
  assert.deepEqual(entry, {
    id: "acme/notes",
    title: "$:/plugins/acme/notes",
    name: "Notes",
    description: "Quick notes",
    version: "1.2.0",
    kind: "plugin",
    source: "acme",
    url: rawUrl(source, commit, "dist/notes.json"),
    sha256: createHash("sha256").update(text).digest("hex"),
  });
});

test("catalogEntry lists TiddlyWiki theme plugins as themes", () => {
  const text = pack({
    title: "$:/themes/acme/dusk",
    "plugin-type": "theme",
    text: "{}",
  });
  const entry = catalogEntry(source, commit, "dist/dusk.json", text);
  assert.equal(entry.kind, "theme");
  assert.equal(entry.id, "acme/dusk");
  assert.equal(entry.name, "dusk");
});

test("catalogEntry rejects files that are not one plugin tiddler", () => {
  assert.throws(
    () => catalogEntry(source, commit, "x.json", "not json"),
    /x\.json/,
  );
  assert.throws(
    () =>
      catalogEntry(
        source,
        commit,
        "x.json",
        JSON.stringify([{ title: "A" }, { title: "B" }]),
      ),
    /one tiddler/,
  );
  assert.throws(
    () =>
      catalogEntry(source, commit, "x.json", pack({ title: "Note", text: "" })),
    /plugin-type/,
  );
  assert.throws(
    () =>
      catalogEntry(
        source,
        commit,
        "x.json",
        pack({ title: "Note", "plugin-type": "plugin" }),
      ),
    /\$:\/plugins\/ or \$:\/themes\//,
  );
});

test("lockProblems names sources without a pinned commit", () => {
  assert.deepEqual(lockProblems([source], {}), ["acme has no pinned commit"]);
  assert.deepEqual(lockProblems([source], { acme: { commit: "main" } }), [
    "acme has no pinned commit",
  ]);
  assert.deepEqual(lockProblems([source], { acme: { commit } }), []);
});

test("nextLock pins each source to its branch head", () => {
  const head = "b".repeat(40);
  assert.deepEqual(nextLock([source], { acme: head }), {
    acme: { commit: head },
  });
});
