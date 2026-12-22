import { describe, expect, it } from "vitest";
import { ASSET_LIMIT_BYTES, readAsset } from "./assets";

const file = (name: string, content: BlobPart = "x") => new File([content], name);

describe("readAsset", () => {
  it("keeps images as base64 and text files as text", async () => {
    expect(await readAsset(file("logo.png", new Uint8Array([137, 80, 78, 71])))).toEqual({
      name: "logo.png",
      type: "image/png",
      text: "iVBORw==",
    });
    expect(await readAsset(file("books.csv", "title\nDune"))).toEqual({
      name: "books.csv",
      type: "text/csv",
      text: "title\nDune",
    });
  });

  it("takes the type from the extension in any case, not from what the file claims", async () => {
    const asset = await readAsset(new File(["<svg/>"], "Icon.SVG", { type: "text/html" }));
    expect(asset).toEqual({ name: "Icon.SVG", type: "image/svg+xml", text: "<svg/>" });
  });

  it("cleans names that would not work in a tiddler title or an import", async () => {
    expect((await readAsset(file("../../My logo [v2].png"))).name).toBe("My-logo-v2-.png");
    expect((await readAsset(file("写真.png"))).name).toBe("写真.png");
  });

  it.each(["run.exe", "page.html", "plugin.js", "folder", ""])("refuses %j and says what works", async (name) => {
    await expect(readAsset(file(name))).rejects.toThrow(/PNG.*CSS.*JSON/);
  });

  it("refuses files over the limit and names the file", async () => {
    const big = file("huge.png", new Uint8Array(ASSET_LIMIT_BYTES + 1));
    await expect(readAsset(big)).rejects.toThrow("huge.png is larger than 2 MB.");
  });

  it("encodes a large file without overflowing the stack", async () => {
    const asset = await readAsset(file("big.png", new Uint8Array(ASSET_LIMIT_BYTES)));
    expect(atob(asset.text)).toHaveLength(ASSET_LIMIT_BYTES);
  });
});
