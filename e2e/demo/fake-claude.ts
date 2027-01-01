// `claude` for the demo recording (bin/claude runs this): reads the prompt on
// stdin, writes the scripted notes into the wiki folder it runs in and prints
// the run as stream-json. DEMO_AGENT_PACE scales the pauses (0 for tests).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { runFor, streamLines, tidFile, tidPath } from "./fake-agent.ts";

if (process.argv.includes("--version")) {
  console.log(process.env.DEMO_AGENT_VERSION ?? "0.0.0-demo (Claude Code)");
  process.exit(0);
}
const pace = Number(process.env.DEMO_AGENT_PACE ?? 1);
for (const { line, pause, write } of streamLines(runFor(readFileSync(0, "utf8")))) {
  await sleep(pause * pace);
  if (write) {
    mkdirSync(dirname(tidPath(write.title)), { recursive: true });
    writeFileSync(tidPath(write.title), tidFile(write));
  }
  process.stdout.write(`${line}\n`);
}
