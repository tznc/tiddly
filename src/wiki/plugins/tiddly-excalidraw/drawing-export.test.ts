import { describe, expect, it, vi } from "vitest";
import { exportDrawing } from "./drawing-export";

const scene = { elements: [{ id: "a" }], appState: {}, files: {} };
const renderers = {
  png: vi.fn(async () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" })),
  svg: vi.fn(async () => "<svg>é</svg>"),
};

describe("exportDrawing", () => {
  it("saves a PNG through the native Save dialog as base64", async () => {
    const save = vi.fn(async () => "/home/me/My Diagram.png");
    const result = await exportDrawing({ title: "My Diagram", format: "png", scene, renderers, save });
    expect(save).toHaveBeenCalledWith("My Diagram", "png", "iVBORw==");
    expect(result).toBe("/home/me/My Diagram.png");
  });

  it("saves SVG markup as UTF-8", async () => {
    const save = vi.fn(async () => null);
    await exportDrawing({ title: "D", format: "svg", scene, renderers, save });
    expect(save).toHaveBeenCalledWith("D", "svg", Buffer.from("<svg>é</svg>", "utf8").toString("base64"));
  });

  it("falls back to a browser download outside the app", async () => {
    const download = vi.fn();
    await exportDrawing({ title: "D", format: "svg", scene, renderers, download });
    expect(download).toHaveBeenCalledWith(expect.any(Blob), "D.svg");
  });
});
