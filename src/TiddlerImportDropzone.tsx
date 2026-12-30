import { useEffect, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { toast } from "sonner";

import { importCanvasFile, isCanvasPath } from "./canvas-import";
import { importFiles } from "./file-import";
import ImportDialog from "./ImportDialog";
import { importTiddlerFiles, pickApkgFiles, readPluginAssetFile, uiZoom } from "./lib/api";
import { useFileDrop } from "./useFileDrop";
import {
  basenameForDisplay,
  filterImportableTiddlerPaths,
  IMPORT_ANKI_EVENT,
  importedPluginTitles,
} from "./wiki-import";
import { cssPoint, type Point } from "./workshop-at";

interface TiddlerImportDropzoneProps {
  /** Called after at least one dropped tiddler was saved to disk. */
  onImported?: () => void;
  /** Called with imported plugin packs: they load only after the user reviews them. */
  onReviewPlugins?: () => void;
  /** Opens the flashcard review. Left out while Flashcards is off. */
  onReviewCards?: () => void;
  /** The plugin workshop's window when the point is on a plugin open there: dropped files then go to that plugin. */
  getWorkshop?: (point: Point) => Window | null;
  /** The wiki frame's document: on the web, files can be dropped there too. */
  wikiDocument?: Document | null;
}

async function addToWorkshop(workshop: Window, paths: string[]) {
  const files = await Promise.all(
    paths.map(async (path) => {
      try {
        return [{ name: basenameForDisplay(path), base64: await readPluginAssetFile(path) }];
      } catch (error) {
        toast.error(String(error));
        return [];
      }
    }),
  );
  workshop.postMessage({ type: "tiddly:workshop-files", files: files.flat() }, "*");
}

/** A path on the desktop, or a file on the web. */
type Dropped = string | File;
const pathOf = (dropped: Dropped) => (typeof dropped === "string" ? dropped : dropped.name);

async function importAll(dropped: Dropped[]) {
  const files = dropped.filter((item) => typeof item !== "string");
  if (files.length > 0) return importFiles(files);
  const paths = dropped.map(pathOf);
  const tiddlerPaths = paths.filter((path) => !isCanvasPath(path));
  const result =
    tiddlerPaths.length > 0 ? await importTiddlerFiles(tiddlerPaths) : { imported: [] as string[], errors: [] };
  let skipped = 0;
  for (const path of paths.filter(isCanvasPath)) {
    try {
      const canvas = await importCanvasFile(path);
      result.imported.push(...canvas.titles);
      skipped += canvas.skipped;
    } catch (error) {
      result.errors.push({ path, message: String(error) });
    }
  }
  if (skipped > 0) {
    const notice = `Skipped ${skipped} card${skipped === 1 ? "" : "s"} with a title that starts with $:/.`;
    return { ...result, notices: [...(result.notices ?? []), notice] };
  }
  return result;
}

async function runImport(
  dropped: Dropped[],
  onImported: () => void,
  onReviewPlugins: () => void,
  onReviewCards?: () => void,
) {
  const progress = toast.loading("Importing…");
  try {
    const result = await importAll(dropped);
    const plugins = importedPluginTitles(result.imported);
    const notes = result.imported.filter((title) => !plugins.includes(title) && !result.counted?.includes(title));
    const cards = result.cards ?? 0;
    const others = notes.length === 1 ? `"${notes[0]}"` : `${notes.length} tiddlers`;
    if (notes.length > 0 && cards === 0) toast.success(`Imported ${others}`);
    for (const notice of result.notices ?? []) toast.warning(notice, { duration: 10000 });
    // After the warnings, so they do not cover its Review button.
    if (cards > 0) {
      const counted = cards === 1 ? "1 card" : `${cards} cards`;
      toast.success(`Imported ${counted}${notes.length > 0 ? ` and ${others}` : ""}`, {
        duration: 10000,
        ...(onReviewCards
          ? { action: { label: "Review", onClick: onReviewCards } }
          : { description: "Turn on Flashcards in Settings > Plugins to review them." }),
      });
    }
    // Last, so no other message covers its Review button.
    if (plugins.length > 0) {
      toast.info(plugins.length === 1 ? "Plugin imported" : `${plugins.length} plugins imported`, {
        description: "Plugins stay off until you review them in Settings.",
        action: { label: "Review", onClick: onReviewPlugins },
      });
    }
    if (result.imported.length > 0) onImported();
    for (const importError of result.errors) {
      toast.error(`Could not import ${importError.path}`, {
        description: importError.message,
      });
    }
  } catch (error) {
    toast.error("Import failed", { description: String(error) });
  } finally {
    toast.dismiss(progress);
  }
}

/**
 * Full-window overlay that imports `.tid` / `.md` / `.org` / `.json` / `.ics` / `.apkg` / `.canvas` / `.pdf` files dropped onto the app —
 * including a tiddler dragged in from a TiddlyWiki open in a real browser tab, which
 * browsers hand off to the OS as a real file drop. Dropped content isn't trusted: a `.tid`
 * can carry wikitext macros, embedded HTML/scripts, or (via a JSON plugin-shaped export) a
 * `$:/plugins/...` tiddler that runs arbitrary JS the next time the wiki loads — so importing
 * always goes through a confirmation dialog naming what's about to be written to disk. `.ics`
 * calendar files are imported the same way (one tiddler per event, see tiddly-calendar). Obsidian
 * `.canvas` files become a tiddly-canvas (see `canvas-import.ts`).
 */
function TiddlerImportDropzone({
  onImported,
  onReviewPlugins,
  onReviewCards,
  getWorkshop,
  wikiDocument,
}: TiddlerImportDropzoneProps) {
  const [dragging, setDragging] = useState<"import" | "plugin" | null>(null);
  const [pending, setPending] = useState<Dropped[] | null>(null);
  const isDraggingFile = useFileDrop(wikiDocument, setPending);
  const onImportedRef = useRef(onImported);
  onImportedRef.current = onImported;
  const onReviewPluginsRef = useRef(onReviewPlugins);
  onReviewPluginsRef.current = onReviewPlugins;

  useEffect(() => {
    const pick = () =>
      void pickApkgFiles().then(
        (paths) => paths.length > 0 && setPending(paths),
        (error) => toast.error("Could not open the file picker", { description: String(error) }),
      );
    window.addEventListener(IMPORT_ANKI_EVENT, pick);
    return () => window.removeEventListener(IMPORT_ANKI_EVENT, pick);
  }, []);

  const getWorkshopRef = useRef(getWorkshop);
  getWorkshopRef.current = getWorkshop;

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    let webview: ReturnType<typeof getCurrentWebview>;
    try {
      webview = getCurrentWebview();
    } catch {
      // Not running inside a real Tauri webview (e.g. unit tests, Storybook-style previews).
      return;
    }

    let zoom = 100;
    const readZoom = () =>
      void uiZoom().then(
        (percent) => {
          zoom = percent ?? 100;
        },
        () => {},
      );
    readZoom();

    webview
      .onDragDropEvent((event) => {
        const { payload } = event;
        const workshopUnder = ({ position }: { position: Point }) => getWorkshopRef.current?.(cssPoint(position, zoom));
        if (payload.type === "enter" || payload.type === "over") {
          if (payload.type === "enter") readZoom();
          setDragging(workshopUnder(payload) ? "plugin" : "import");
          return;
        }
        if (payload.type === "leave") {
          setDragging(null);
          return;
        }
        // payload.type === "drop"
        setDragging(null);
        const workshop = workshopUnder(payload);
        if (workshop) {
          void addToWorkshop(workshop, payload.paths);
          return;
        }
        const paths = filterImportableTiddlerPaths(payload.paths);
        if (paths.length === 0) {
          toast.error("Nothing to import", {
            description: "Drop a .tid, .md, .org, .json, .ics, .apkg, Obsidian .canvas or .pdf file.",
          });
          return;
        }
        setPending(paths);
      })
      .then((fn) => {
        if (cancelled) {
          fn();
          return;
        }
        unlisten = fn;
      })
      .catch((error) => {
        console.error("[tiddly] TiddlerImportDropzone: failed to attach drag-drop listener", error);
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  return (
    <>
      {dragging || isDraggingFile ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-50 grid place-items-center border-4 border-dashed border-primary bg-primary/10"
        >
          <div className="rounded-2xl bg-card px-6 py-4 text-center shadow-2xl">
            <p className="m-0 text-xs font-bold uppercase tracking-[0.16em] text-primary">
              {dragging === "plugin" ? "Drop to add to the plugin" : "Drop to import"}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {dragging === "plugin"
                ? "Images, MP3, CSS, JSON, CSV or text files up to 2 MB"
                : isDraggingFile
                  ? ".tid or .json files"
                  : ".tid, .md, .org, .json, .ics, Anki .apkg, Obsidian .canvas or .pdf files"}
            </p>
          </div>
        </div>
      ) : null}

      <ImportDialog
        paths={pending?.map(pathOf) ?? null}
        onClose={() => setPending(null)}
        onImport={() => {
          if (!pending) return;
          setPending(null);
          void runImport(
            pending,
            () => onImportedRef.current?.(),
            () => onReviewPluginsRef.current?.(),
            onReviewCards,
          );
        }}
      />
    </>
  );
}

export default TiddlerImportDropzone;
