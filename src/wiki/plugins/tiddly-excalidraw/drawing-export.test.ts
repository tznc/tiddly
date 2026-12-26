import { describe, expect, it, vi } from "vitest";
import { exportDrawing, exportFailure } from "./drawing-export";

const scene = { elements: [{ id: "a" }], appState: {}, files: {} };
const renderers = {
  png: vi.fn(async () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" })),
  svg: vi.fn(async () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.textContent = "é\u00a0km";
    return svg;
  }),
};

describe("exportDrawing", () => {
  it("saves a PNG through the native Save dialog as base64", async () => {
    const save = vi.fn(async () => "/home/me/My Diagram.png");
    const result = await exportDrawing({ title: "My Diagram", format: "png", scene, renderers, save });
    expect(save).toHaveBeenCalledWith("My Diagram", "png", "iVBORw==");
    expect(result).toBe("/home/me/My Diagram.png");
  });

  it("saves SVG as XML in UTF-8, so that a non-breaking space does not stop the file from opening", async () => {
    const save = vi.fn(async () => null);
    await exportDrawing({ title: "D", format: "svg", scene, renderers, save });
    const markup = '<svg xmlns="http://www.w3.org/2000/svg">é\u00a0km</svg>';
    expect(save).toHaveBeenCalledWith("D", "svg", Buffer.from(markup, "utf8").toString("base64"));
  });

  it("falls back to a browser download outside the app", async () => {
    const download = vi.fn();
    await exportDrawing({ title: "D", format: "svg", scene, renderers, download });
    expect(download).toHaveBeenCalledWith(expect.any(Blob), "D.svg");
  });
});

describe("exportFailure", () => {
  it("gives the reason, also when the app rejects with plain text", () => {
    expect(exportFailure("svg", "No space left on device")).toBe("Could not export SVG: No space left on device");
    expect(exportFailure("png", new Error("No space left on device"))).toBe(
      "Could not export PNG: No space left on device",
    );
  });

  it("says that a drawing is too large when no PNG can be made from it", () => {
    expect(exportFailure("png", new Error("couldn't export to blob"))).toBe(
      "Could not export PNG: the drawing is too large. Try Export SVG.",
    );
  });
});
