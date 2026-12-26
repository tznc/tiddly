import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { seed } from "../../e2e/demo/seed.ts";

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

  it("stores notes as Markdown, so the note written on camera is a .md file", () => {
    expect(read("$__config_tiddly_MarkdownStorage.tid")).toMatch(/\nyes\n$/);
  });

  it("does not leave the journal note the demo writes on camera", () => {
    expect(files).not.toContain("Journal 11 December.tid");
  });
});
