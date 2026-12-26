// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { zip } from "./zip";

it("makes a zip that opens with every file and its text", async () => {
  const files = { "tiddlers/Café.tid": "title: Café\n\nx", "tiddlywiki.info": "{}", "tiddlers/Empty.tid": "" };
  const dir = mkdtempSync(join(tmpdir(), "zip-"));
  writeFileSync(join(dir, "wiki.zip"), new Uint8Array(await zip(files).arrayBuffer()));
  execFileSync("python3", ["-m", "zipfile", "-e", join(dir, "wiki.zip"), dir]);
  for (const [path, text] of Object.entries(files)) expect(readFileSync(join(dir, path), "utf8")).toBe(text);
});

it("puts a binary file's own bytes in the zip", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zip-"));
  writeFileSync(
    join(dir, "wiki.zip"),
    new Uint8Array(await zip({ "Paper.pdf": { base64: "JVBERi3/AA==" } }).arrayBuffer()),
  );
  execFileSync("python3", ["-m", "zipfile", "-e", join(dir, "wiki.zip"), dir]);
  expect([...readFileSync(join(dir, "Paper.pdf"))]).toEqual([0x25, 0x50, 0x44, 0x46, 0x2d, 0xff, 0x00]);
});
