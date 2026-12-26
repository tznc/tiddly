import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = join(import.meta.dirname, "../../scripts/ci/changed.sh");

const git = (cwd: string, ...args: string[]) => spawnSync("git", args, { cwd, encoding: "utf8" }).stdout.trim();

const commitFiles = (root: string, files: string[]) => {
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), `${Math.random()}`);
  }
  git(root, "add", "-A");
  git(root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "c");
  return git(root, "rev-parse", "HEAD");
};

const scratchRepo = () => {
  const root = mkdtempSync(join(tmpdir(), "changed-"));
  git(root, "init", "-q");
  return { root, base: commitFiles(root, ["README.md"]) };
};

const mergedPr = (prFiles: string[], mainFiles: string[]) => {
  const { root, base } = scratchRepo();
  const main = git(root, "branch", "--show-current");
  git(root, "checkout", "-qb", "pr");
  commitFiles(root, prFiles);
  git(root, "checkout", "-q", main);
  commitFiles(root, mainFiles);
  git(root, "-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "--no-ff", "pr");
  return { root, base, head: git(root, "rev-parse", "HEAD") };
};

const changedOn = (event: string, root: string, base: string, head: string, ...pathspecs: string[]) =>
  spawnSync("bash", [SCRIPT, base, head, ...pathspecs], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GITHUB_EVENT_NAME: event },
  });

const changed = (root: string, base: string, head: string, ...pathspecs: string[]) =>
  changedOn("pull_request", root, base, head, ...pathspecs);

describe("changed.sh", () => {
  it("prints true when a changed file matches a pathspec", () => {
    const { root, base } = scratchRepo();
    const head = commitFiles(root, ["src/a.ts"]);
    expect(changed(root, base, head, ":(glob)src/**").stdout.trim()).toBe("true");
  });

  it("prints false when no changed file matches", () => {
    const { root, base } = scratchRepo();
    const head = commitFiles(root, ["web/a.ts"]);
    expect(changed(root, base, head, ":(glob)src/**").stdout.trim()).toBe("false");
  });

  it("honours exclude pathspecs", () => {
    const { root, base } = scratchRepo();
    const head = commitFiles(root, ["web/a.ts", "docs/b.md"]);
    const result = changed(root, base, head, ":(glob)**", ":(exclude,glob)web/**", ":(exclude,glob)**/*.md");
    expect(result.stdout.trim()).toBe("false");
  });

  it("ignores what main changed after the PR's base", () => {
    const { root, base, head } = mergedPr(["web/a.ts"], ["src/a.ts"]);
    expect(changed(root, base, head, ":(glob)src/**").stdout.trim()).toBe("false");
  });

  it("sees what the PR changed when main has moved", () => {
    const { root, base, head } = mergedPr(["src/a.ts"], ["web/a.ts"]);
    expect(changed(root, base, head, ":(glob)src/**").stdout.trim()).toBe("true");
  });

  it("keeps the given base on other events", () => {
    const { root, base, head } = mergedPr(["web/a.ts"], ["src/a.ts"]);
    expect(changedOn("push", root, base, head, ":(glob)src/**").stdout.trim()).toBe("true");
  });

  it("fails when base is missing", () => {
    const { root } = scratchRepo();
    const head = commitFiles(root, ["src/a.ts"]);
    expect(changed(root, "", head, ":(glob)**").status).not.toBe(0);
  });
});
