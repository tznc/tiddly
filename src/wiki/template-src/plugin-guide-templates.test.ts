import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validatePack } from "./plugin-validate";
import { buildPack, type WriteArgs } from "./plugin-write";

const guideDir = join(process.cwd(), "src-tauri", "src", "plugin_guide");
const CORE_WIDGETS = [
  "list",
  "link",
  "button",
  "view",
  "transclude",
  "checkbox",
  "action-createtiddler",
  "action-setfield",
  "action-navigate",
];

const templateArgs = (file: string): WriteArgs => {
  const text = readFileSync(join(guideDir, file), "utf8");
  const lines = text.slice(text.indexOf("    {")).split("\n");
  const block = lines.slice(
    0,
    lines.findIndex((line) => line && !line.startsWith("    ")),
  );
  return JSON.parse(block.map((line) => line.replace(/^ {4}/, "")).join("\n")) as WriteArgs;
};

/* Every template in the agent guide builds a pack that passes validation as written. */
describe("plugin guide templates", () => {
  const files = readdirSync(guideDir).filter((file) => file.startsWith("template-"));

  it.each(files)("%s validates", (file) => {
    const pack = buildPack(undefined, templateArgs(file));
    expect(validatePack(pack, CORE_WIDGETS)).toMatchObject({ ok: true, errors: [] });
  });
});
