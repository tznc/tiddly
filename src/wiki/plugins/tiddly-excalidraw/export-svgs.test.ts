import { describe, expect, it, vi } from "vitest";
import { collectDrawingSvgs, loadSceneRenderer } from "./export-svgs";

const scene = (id: string) => JSON.stringify({ elements: [{ id }] });

describe("collectDrawingSvgs", () => {
  it("renders every drawing scene of the export to SVG markup, keyed by scene text", async () => {
    const exportDrawingScenes = vi.fn(async () => [scene("a"), scene("b")]);
    const render = vi.fn(async (text: string) => `<svg>${JSON.parse(text).elements[0].id}</svg>`);
    const svgs = await collectDrawingSvgs({ export_drawing_scenes: exportDrawingScenes }, ["sub1"], () => render);
    expect(exportDrawingScenes).toHaveBeenCalledWith(["sub1"]);
    expect(svgs).toEqual({ [scene("a")]: "<svg>a</svg>", [scene("b")]: "<svg>b</svg>" });
  });

  it("skips a drawing that fails to render, so the export still runs with its JSON", async () => {
    const render = async (text: string) => {
      if (text === scene("bad")) throw new Error("boom");
      return "<svg/>";
    };
    const svgs = await collectDrawingSvgs(
      { export_drawing_scenes: async () => [scene("bad"), scene("ok")] },
      [],
      () => render,
    );
    expect(svgs).toEqual({ [scene("ok")]: "<svg/>" });
  });

  it("returns nothing when the drawings plugin or the bridge command is missing", async () => {
    expect(await collectDrawingSvgs({ export_drawing_scenes: async () => [scene("a")] }, [], () => null)).toEqual({});
    expect(await collectDrawingSvgs({}, [], () => async () => "<svg/>")).toEqual({});
  });
});

describe("loadSceneRenderer", () => {
  it("writes a picture that an image can show, whatever its text holds", async () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.textContent = "two\u00a0words";
    const render = loadSceneRenderer(() => ({ renderSvg: async () => svg }));
    expect(await render?.(scene("a"))).toBe('<svg xmlns="http://www.w3.org/2000/svg">two\u00a0words</svg>');
  });

  it("draws no picture for a drawing that cannot be read", async () => {
    const renderSvg = vi.fn();
    await expect(loadSceneRenderer(() => ({ renderSvg }))?.("<<<<<<< HEAD")).rejects.toThrow("cannot be read");
    expect(renderSvg).not.toHaveBeenCalled();
  });
});
