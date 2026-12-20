import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CORE_IMAGE_ICONS, lucideCoreImageTiddlers } from "./lucide-core-images";

const coreImagesDir = path.join(process.cwd(), "node_modules/tiddlywiki/core/images");
const coreImageNames = fs
  .readdirSync(coreImagesDir)
  .filter((name) => name.endsWith(".tid"))
  .map((name) => name.slice(0, -".tid".length));

describe("lucide core images", () => {
  const tiddlers = new Map(lucideCoreImageTiddlers().map((t) => [t.title, t]));

  it("replaces every TiddlyWiki core image", () => {
    expect(Object.keys(CORE_IMAGE_ICONS).sort()).toEqual([...coreImageNames].sort());
    for (const name of coreImageNames) expect(tiddlers.has(`$:/core/images/${name}`)).toBe(true);
  });

  it("emits lucide stroke markup that keeps the core size parameter and class", () => {
    const edit = tiddlers.get("$:/core/images/edit-button");
    expect(edit?.tags).toBe("$:/tags/Image");
    expect(edit?.text).toContain('\\parameters (size:"22pt")');
    expect(edit?.text).toContain('class="tc-image-edit-button tc-image-button tc-image-lucide"');
    expect(edit?.text).toContain('viewBox="0 0 24 24"');
    expect(edit?.text).toContain('<g fill="none" stroke="currentColor" stroke-width="2"');
    // lucide "pencil"
    expect(edit?.text).toContain('d="m15 5 4 4"');
  });

  it("keeps the clean and dirty groups of the dynamic save button", () => {
    const text = tiddlers.get("$:/core/images/save-button-dynamic")?.text ?? "";
    expect(text).toContain('class="tc-image-save-button-dynamic-clean"');
    expect(text).toContain('class="tc-image-save-button-dynamic-dirty"');
  });

  it("keeps the busy state of the network activity icon", () => {
    expect(tiddlers.get("$:/core/images/network-activity")?.text).toContain("tc-network-activity-background");
  });

  it("leaves the blank image empty", () => {
    expect(tiddlers.get("$:/core/images/blank")?.text).not.toContain("<path");
  });
});
