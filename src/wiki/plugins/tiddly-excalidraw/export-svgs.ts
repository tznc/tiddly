/**
 * Export step for drawings: the Rust exporter cannot run Excalidraw, so the webview renders each
 * drawing scene to SVG markup and passes the map (scene text → SVG) to `subwiki_export`.
 */
import type * as EditorLib from "./editor-lib";
import { readScene } from "./excalidraw-core";

export type RenderScene = (sceneText: string) => Promise<string>;

export interface DrawingExportBridge {
  export_drawing_scenes?: (subwikiIds: string[]) => Promise<string[]>;
}

/** The editor library's renderer, or null while the drawings plugin is disabled. */
export const loadSceneRenderer = (require: (title: string) => unknown): RenderScene | null => {
  let lib: typeof EditorLib;
  try {
    lib = require("$:/plugins/tiddly-app-excalidraw/editor.js") as typeof EditorLib;
  } catch {
    return null;
  }
  // Exports use the light theme, like the exported pages. `outerHTML` would write HTML, such as
  // `&nbsp;`, which stops the whole picture from showing.
  return async (sceneText) => {
    const scene = readScene(sceneText);
    if (!scene) throw new Error("this drawing cannot be read");
    return new XMLSerializer().serializeToString(await lib.renderSvg(scene, false));
  };
};

export const collectDrawingSvgs = async (
  bridge: DrawingExportBridge,
  subwikiIds: string[],
  loadRenderer: () => RenderScene | null,
): Promise<Record<string, string>> => {
  if (!bridge.export_drawing_scenes) return {};
  const render = loadRenderer();
  if (!render) return {};
  const svgs: Record<string, string> = {};
  for (const scene of await bridge.export_drawing_scenes(subwikiIds)) {
    try {
      svgs[scene] = await render(scene);
    } catch (error) {
      console.warn("[tiddly-excalidraw] drawing left as JSON in export:", error);
    }
  }
  return svgs;
};
