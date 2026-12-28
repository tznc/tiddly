/**
 * The heavy half of tiddly-excalidraw: React, Excalidraw and its stylesheet. Shipped as a
 * `module-type: library` tiddler, so TiddlyWiki only runs it the first time a drawing renders.
 */
import {
  Excalidraw,
  exportToBlob,
  exportToSvg,
  isElementLink,
  MainMenu,
  restoreElements,
} from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useRef, useState } from "react";
import type { LibraryItems } from "@excalidraw/excalidraw/types";
import { createRoot } from "react-dom/client";
import excalidrawCss from "tiddly-excalidraw-css";
import { useCloseButton } from "./drawing-close";
import { EditorBoundary } from "./editor-boundary";
import type { LibraryItem, Scene } from "./excalidraw-core";

export { showCopyNotice, showExportError } from "./copy-notice";

const STYLE_ID = "tiddly-excalidraw-css";

const injectCss = (doc: Document): void => {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = excalidrawCss;
  doc.head.appendChild(style);
};

// Excalidraw's element and file types are internal; scenes come from disk, so they cross as `unknown`.
type ExportInput = Parameters<typeof exportToSvg>[0];
type RestoreInput = Parameters<typeof restoreElements>[0];
type InitialData = NonNullable<Parameters<typeof Excalidraw>[0]["initialData"]>;

const exportInput = (scene: Scene, dark: boolean): ExportInput =>
  ({
    elements: restoreElements(scene.elements as unknown as RestoreInput, null),
    files: scene.files,
    appState: { ...scene.appState, exportBackground: true, exportWithDarkMode: dark },
    exportPadding: 16,
  }) as unknown as ExportInput;

export const renderSvg = (scene: Scene, dark: boolean): Promise<SVGSVGElement> => exportToSvg(exportInput(scene, dark));

/** PNG at 2x, so exports stay sharp on high-density screens, unless `scaleFor` picks another. */
export const renderPng = (scene: Scene, dark: boolean, scaleFor = (_w: number, _h: number) => 2): Promise<Blob> => {
  const input = exportInput(scene, dark);
  return exportToBlob({
    ...input,
    getDimensions: (width: number, height: number) => {
      const scale = scaleFor(width, height);
      return { width: width * scale, height: height * scale, scale };
    },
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
  onOpenLink(link: string | null): void;
  onExport(format: "png" | "svg", scene: Scene): void;
  onClose(): void;
  onError(error: Error): void;
}

const DrawingEditor = ({
  scene,
  dark,
  libraryItems,
  onChange,
  onLibraryChange,
  onOpenLink,
  onExport,
  onClose,
}: Omit<EditorProps, "onError">) => {
  // Excalidraw loads the scene asynchronously, where a throw leaves "Loading scene..." up for good.
  // Restoring it here first puts that error in front of the boundary.
  useState(() => restoreElements(scene.elements as unknown as RestoreInput, null, { repairBindings: true }));
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  const closeButton = useCloseButton({ api, onClose });
  const exportCurrent = (format: "png" | "svg") => {
    if (!api.current) return;
    const current = {
      elements: api.current.getSceneElements(),
      appState: api.current.getAppState(),
      files: api.current.getFiles(),
    } as unknown as Scene;
    onExport(format, current);
  };
  return (
    <div className="tiddly-excalidraw-editor">
      <Excalidraw
        autoFocus
        excalidrawAPI={(instance) => {
          api.current = instance;
        }}
        initialData={{
          ...(scene as unknown as InitialData),
          libraryItems: libraryItems as unknown as LibraryItems,
          scrollToContent: true,
        }}
        theme={dark ? "dark" : "light"}
        onChange={(elements, appState, files) => onChange({ elements, appState, files } as unknown as Scene)}
        onLibraryChange={(items) => onLibraryChange(items as unknown as LibraryItem[])}
        onLinkOpen={(element, event) => {
          // Excalidraw opens what is not prevented here, some of it in this frame.
          event.preventDefault();
          if (element.link && isElementLink(element.link)) api.current?.scrollToContent(element.link);
          else onOpenLink(element.link);
        }}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false } }}
        renderTopRightUI={() => closeButton}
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

/** Mounts the full-screen editor into `container`. `setDark` changes its theme and keeps its state. */
export const mountEditor = (container: HTMLElement, props: EditorProps) => {
  injectCss(container.ownerDocument);
  const root = createRoot(container);
  const setDark = (dark: boolean) =>
    root.render(
      <EditorBoundary onError={props.onError}>
        <DrawingEditor {...props} dark={dark} />
      </EditorBoundary>,
    );
  setDark(props.dark);
  return { setDark, unmount: () => root.unmount() };
};
