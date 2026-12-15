import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ASK, TASK, runFor, streamLines } from "../../e2e/demo/fake-agent.ts";

const bin = join(import.meta.dirname, "../../e2e/demo/bin/claude");
const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("demo fake agent", () => {
  it("writes Week 50 for the dock's ask, linking each journal entry", () => {
    const run = runFor(ASK);
    const week = run.writes.find((w) => w.title === "Week 50");
    expect(week?.text).toContain("[[Journal 9 December]]");
    expect(week?.text).toContain("[[Journal 11 December]]");
    expect(week?.text).toMatch(/Follow-ups/);
  });

  it("writes a note for each book the Reading list has none for, for the board's task", () => {
    const titles = runFor(`Task: Book notes\n\n${TASK}`).writes.map((w) => w.title);
    expect(titles).toContain("The Left Hand of Darkness");
    expect(titles).toContain("A Psalm for the Wild-Built");
    expect(titles).not.toContain("Piranesi");
  });

  it("only replies to a prompt it has no script for", () => {
    expect(runFor("Hello").writes).toEqual([]);
  });

  it("streams the lines the app parses: init, tool use and result, text, then the result", () => {
    const lines = streamLines(runFor(ASK)).map((l) => JSON.parse(l.line));
    expect(lines[0]).toMatchObject({ type: "system", subtype: "init" });
    expect(lines.some((l) => l.type === "assistant" && l.message.content[0].name === "Write")).toBe(true);
    expect(lines.some((l) => l.type === "user" && l.message.content[0].type === "tool_result")).toBe(true);
    expect(lines.some((l) => l.type === "stream_event" && l.event.delta.type === "text_delta")).toBe(true);
    expect(lines.at(-1)).toMatchObject({ type: "result", is_error: false });
  });

  it("runs as `claude`: writes the notes into the wiki folder it runs in", () => {
    const dir = mkdtempSync(join(tmpdir(), "tiddly-demo-agent-"));
    dirs.push(dir);
    const out = execFileSync(bin, ["-p", "--output-format", "stream-json"], {
      cwd: dir,
      input: ASK,
      encoding: "utf8",
      env: { ...process.env, DEMO_AGENT_PACE: "0" },
    });
    expect(readdirSync(join(dir, "tiddlers"))).toContain("Week 50.tid");
    expect(readFileSync(join(dir, "tiddlers", "Week 50.tid"), "utf8")).toMatch(/^title: Week 50$/m);
    expect(JSON.parse(out.trim().split("\n").at(-1) as string).type).toBe("result");
  });

  it("answers `--version`, which the app uses to find the CLI", () => {
    expect(execFileSync(bin, ["--version"], { encoding: "utf8" })).toMatch(/Claude Code/);
  });
});
