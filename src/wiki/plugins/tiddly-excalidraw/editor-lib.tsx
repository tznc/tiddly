/**
 * The heavy half of tiddly-excalidraw: React, Excalidraw and its stylesheet. Shipped as a
 * `module-type: library` tiddler, so TiddlyWiki only runs it the first time a drawing renders.
 */
import { Excalidraw, exportToBlob, exportToSvg, MainMenu, restoreElements } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useRef } from "react";
import type { LibraryItems } from "@excalidraw/excalidraw/types";
import { createRoot } from "react-dom/client";
import excalidrawCss from "tiddly-excalidraw-css";
import { Button } from "../components/ui/button";
import { type LibraryItem, linkToTitle, type Scene } from "./excalidraw-core";

const STYLE_ID = "tiddly-excalidraw-css";

const injectCss = (doc: Document): void => {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = excalidrawCss;
  doc.head.appendChild(style);
};

// biome-ignore lint/suspicious/noExplicitAny: Excalidraw's element/file types are internal; scenes come from disk.
const exportInput = (scene: Scene, dark: boolean): any => ({
  // biome-ignore lint/suspicious/noExplicitAny: see above.
  elements: restoreElements(scene.elements as any, null),
  files: scene.files,
  appState: { ...scene.appState, exportBackground: true, exportWithDarkMode: dark },
  exportPadding: 16,
});

export const renderSvg = (scene: Scene, dark: boolean): Promise<SVGSVGElement> => exportToSvg(exportInput(scene, dark));

/** PNG at 2x, so exports stay sharp on high-density screens. */
export const renderPng = (scene: Scene, dark: boolean): Promise<Blob> => {
  const input = exportInput(scene, dark);
  return exportToBlob({
    ...input,
    getDimensions: (width: number, height: number) => ({ width: width * 2, height: height * 2, scale: 2 }),
    mimeType: "image/png",
    quality: 1,
  });
};

export interface EditorProps {
  scene: Scene;
  dark: boolean;
  libraryItems: LibraryItem[];
  onChange(scene: Scene): void;
  onLibraryChange(items: LibraryItem[]): void;
  onOpenTiddler(title: string): void;
  onExport(format: "png" | "svg", scene: Scene): void;
  onClose(): void;
}

const DrawingEditor = ({
  scene,
  dark,
  libraryItems,
  onChange,
  onLibraryChange,
  onOpenTiddler,
  onExport,
  onClose,
}: EditorProps) => {
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  const exportCurrent = (format: "png" | "svg") => {
    if (!api.current) return;
    // biome-ignore lint/suspicious/noExplicitAny: see exportInput.
    const current = {
      elements: api.current.getSceneElements(),
      appState: api.current.getAppState(),
      files: api.current.getFiles(),
    } as any;
    onExport(format, current);
  };
  return (
    <div className="tiddly-excalidraw-editor">
      <Excalidraw
        excalidrawAPI={(instance) => {
          api.current = instance;
        }}
        // biome-ignore lint/suspicious/noExplicitAny: see exportInput.
        initialData={{
          ...(scene as any),
          libraryItems: libraryItems as unknown as LibraryItems,
          scrollToContent: true,
        }}
        theme={dark ? "dark" : "light"}
        // biome-ignore lint/suspicious/noExplicitAny: see exportInput.
        onChange={(elements, appState, files) =>
          onChange({ elements: elements as any, appState: appState as any, files: files as any })
        }
        onLibraryChange={(items) => onLibraryChange(items as unknown as LibraryItem[])}
        onLinkOpen={(element, event) => {
          const title = linkToTitle(element.link);
          if (!title) return;
          event.preventDefault();
          onOpenTiddler(title);
        }}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false } }}
        renderTopRightUI={() => (
          <Button className="tiddly-excalidraw-done" onClick={onClose}>
            Done
          </Button>
        )}
      >
        {/* Excalidraw's own image export downloads via <a download>, which the app's webview ignores. */}
        <MainMenu>
          <MainMenu.Item onSelect={() => exportCurrent("png")}>Export PNG…</MainMenu.Item>
          <MainMenu.Item onSelect={() => exportCurrent("svg")}>Export SVG…</MainMenu.Item>
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.DefaultItems.Help />
        </MainMenu>
      </Excalidraw>
    </div>
  );
};

/** Mounts the full-screen editor into `container` and returns an unmount function. */
export const mountEditor = (container: HTMLElement, props: EditorProps): (() => void) => {
  injectCss(container.ownerDocument);
  const root = createRoot(container);
  root.render(<DrawingEditor {...props} />);
  return () => root.unmount();
};
