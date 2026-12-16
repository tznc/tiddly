import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { configureAgent, seed } from "../../e2e/demo/seed.ts";

const dir = mkdtempSync(join(tmpdir(), "tiddly-demo-seed-"));
seed(dir);
const files = readdirSync(join(dir, "tiddlers"));
const read = (name: string) => readFileSync(join(dir, "tiddlers", name), "utf8");

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("demo wiki seed", () => {
  it("leaves rough journal notes for the agent to summarise, and no summary yet", () => {
    const journal = files.filter((name) => name.startsWith("Journal "));
    expect(journal.length).toBeGreaterThanOrEqual(2);
    for (const name of journal) expect(read(name)).toMatch(/^tags: Journal$/m);
    expect(files).not.toContain("Week 50.tid");
  });

  it("lists books on the Reading list that have no note yet, for the board's task", () => {
    expect(read("Reading list.tid")).toContain("The Left Hand of Darkness");
    expect(files).not.toContain("The Left Hand of Darkness.tid");
  });

  it("does not leave the journal note the demo writes on camera", () => {
    expect(files).not.toContain("Journal 11 December.tid");
  });
});

describe("demo agent settings", () => {
  it("denies shell commands, which a headless run could not approve anyway", () => {
    configureAgent(dir);
    const settings = JSON.parse(read("../.claude/settings.json")) as { permissions: { deny: string[] } };
    expect(settings.permissions.deny).toContain("Bash");
  });
});
