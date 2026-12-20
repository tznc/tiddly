import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const script = resolve("scripts/check-migration-order.sh");

/** A repo whose `main` has `mainFiles`; returns helpers to branch and run the check. */
const repo = (mainFiles) => {
  const dir = mkdtempSync(join(tmpdir(), "migration-order-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  const add = (...names) => {
    mkdirSync(join(dir, "supabase/migrations"), { recursive: true });
    for (const name of names) writeFileSync(join(dir, "supabase/migrations", name), "select 1;\n");
    git("add", ".");
    git("commit", "-q", "-m", names.join(" "));
  };
  add(...mainFiles);
  const check = (base = "main") => spawnSync(script, [base], { cwd: dir, encoding: "utf8" });
  return { git, add, check };
};

test("passes a new migration that sorts after main's newest", () => {
  const { git, add, check } = repo(["20261220000000_a.sql"]);
  git("checkout", "-q", "-b", "feature");
  add("20261221000000_b.sql");
  assert.equal(check().status, 0);
});

test("fails a new migration numbered at or before main's newest", () => {
  const { git, add, check } = repo(["20261220000000_a.sql"]);
  git("checkout", "-q", "-b", "feature");
  add("20261219000000_b.sql");
  const result = check();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /20261219000000_b\.sql must sort after 20261220000000_a\.sql/);
});

test("fails when two migrations share a version anywhere in the folder", () => {
  const { check } = repo(["20261220000000_a.sql", "20261220000000_b.sql"]);
  const result = check();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /version 20261220000000 is used by 20261220000000_a\.sql, 20261220000000_b\.sql/);
});

test("compares a stacked branch against main, not its parent branch", () => {
  const { git, add, check } = repo(["20261220000000_a.sql"]);
  git("checkout", "-q", "-b", "parent");
  git("checkout", "-q", "-b", "child");
  add("20261220000000_mine.sql");
  git("checkout", "-q", "main");
  add("20261221000000_other.sql");
  git("checkout", "-q", "child");
  const result = check("main");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /20261220000000_mine\.sql must sort after 20261221000000_other\.sql/);
});

test("checks every base it is given, so a stacked PR is held to its parent and to main", () => {
  const { git, add, check } = repo(["20261220000000_a.sql"]);
  git("checkout", "-q", "-b", "parent");
  add("20261222000000_parent.sql");
  git("checkout", "-q", "-b", "child");
  add("20261221000000_mine.sql");
  const result = spawnSync(script, ["parent", "main"], {
    cwd: git("rev-parse", "--show-toplevel").toString().trim(),
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(
    result.stdout,
    /20261221000000_mine\.sql must sort after 20261222000000_parent\.sql, the newest migration on parent/,
  );
});
