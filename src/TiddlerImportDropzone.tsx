import { useEffect, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./components/alert-dialog";
import { importCanvasFile, isCanvasPath } from "./canvas-import";
import { importTiddlerFiles, readPluginAssetFile } from "./lib/api";
import { basenameForDisplay, filterImportableTiddlerPaths, importedPluginTitles } from "./wiki-import";

interface TiddlerImportDropzoneProps {
  /** Called after at least one dropped tiddler was saved to disk. */
  onImported?: () => void;
  /** Called with imported plugin packs: they load only after the user reviews them. */
  onReviewPlugins?: () => void;
  /** The plugin workshop's window while a plugin is open there: dropped files then go to that plugin. */
  getWorkshop?: () => Window | null;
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

async function importAll(paths: string[]) {
  const tiddlerPaths = paths.filter((path) => !isCanvasPath(path));
  const result =
    tiddlerPaths.length > 0 ? await importTiddlerFiles(tiddlerPaths) : { imported: [] as string[], errors: [] };
  for (const path of paths.filter(isCanvasPath)) {
    try {
      result.imported.push(...(await importCanvasFile(path)));
    } catch (error) {
      result.errors.push({ path, message: String(error) });
    }
  }
  return result;
}

async function runImport(paths: string[], onImported: () => void, onReviewPlugins: () => void) {
  try {
    const result = await importAll(paths);
    const plugins = importedPluginTitles(result.imported);
    if (plugins.length > 0) {
      toast.info(plugins.length === 1 ? `"${plugins[0]}" is a plugin` : `${plugins.length} plugins imported`, {
        description: "Plugins stay off until you review them in Settings.",
        action: { label: "Review", onClick: onReviewPlugins },
      });
    }
    if (result.imported.length > 0) {
      toast.success(
        result.imported.length === 1
          ? `Imported "${result.imported[0]}"`
          : `Imported ${result.imported.length} tiddlers`,
      );
      onImported();
    }
    for (const importError of result.errors) {
      toast.error(`Could not import ${importError.path}`, {
        description: importError.message,
      });
    }
  } catch (error) {
    toast.error("Import failed", { description: String(error) });
  }
}

/**
 * Full-window overlay that imports `.tid` / `.md` / `.json` / `.ics` / `.apkg` / `.canvas` / `.pdf` files dropped onto the app —
 * including a tiddler dragged in from a TiddlyWiki open in a real browser tab, which
 * browsers hand off to the OS as a real file drop. Dropped content isn't trusted: a `.tid`
 * can carry wikitext macros, embedded HTML/scripts, or (via a JSON plugin-shaped export) a
 * `$:/plugins/...` tiddler that runs arbitrary JS the next time the wiki loads — so importing
 * always goes through a confirmation dialog naming what's about to be written to disk. `.ics`
 * calendar files are imported the same way (one tiddler per event, see tiddly-calendar). Obsidian
 * `.canvas` files become a tiddly-canvas (see `canvas-import.ts`).
 */
function TiddlerImportDropzone({ onImported, onReviewPlugins, getWorkshop }: TiddlerImportDropzoneProps) {
  const [dragging, setDragging] = useState<"import" | "plugin" | null>(null);
  const [pendingPaths, setPendingPaths] = useState<string[] | null>(null);
  const onImportedRef = useRef(onImported);
  onImportedRef.current = onImported;
  const onReviewPluginsRef = useRef(onReviewPlugins);
  onReviewPluginsRef.current = onReviewPlugins;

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

    webview
      .onDragDropEvent((event) => {
        const { payload } = event;
        if (payload.type === "enter" || payload.type === "over") {
          setDragging(getWorkshopRef.current?.() ? "plugin" : "import");
          return;
        }
        if (payload.type === "leave") {
          setDragging(null);
          return;
        }
        // payload.type === "drop"
        setDragging(null);
        const workshop = getWorkshopRef.current?.();
        if (workshop) {
          void addToWorkshop(workshop, payload.paths);
          return;
        }
        const paths = filterImportableTiddlerPaths(payload.paths);
        if (paths.length === 0) {
          toast.error("Nothing to import", {
            description: "Drop a .tid, .md, .json, .ics, .apkg, Obsidian .canvas or .pdf file.",
          });
          return;
        }
        setPendingPaths(paths);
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
      {dragging ? (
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
                : ".tid, .md, .json, .ics, Anki .apkg, Obsidian .canvas or .pdf files"}
            </p>
          </div>
        </div>
      ) : null}

      <AlertDialog
        open={pendingPaths !== null}
        onOpenChange={(open) => {
          if (!open) setPendingPaths(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Import {pendingPaths?.length === 1 ? "1 file" : `${pendingPaths?.length ?? 0} files`}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This content comes from outside the app and hasn't been checked. A tiddler (or a calendar event's
              description) can contain wikitext macros or embedded scripts that run inside your wiki once imported, with
              the same access as anything else you've written — only import files you trust.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {pendingPaths ? (
            <ul className="m-0 max-h-40 list-none space-y-1 overflow-y-auto rounded-md border border-border bg-muted/50 p-3 text-sm">
              {pendingPaths.map((path) => (
                <li className="truncate" key={path} title={path}>
                  {basenameForDisplay(path)}
                </li>
              ))}
            </ul>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!pendingPaths) return;
                const paths = pendingPaths;
                setPendingPaths(null);
                void runImport(
                  paths,
                  () => onImportedRef.current?.(),
                  () => onReviewPluginsRef.current?.(),
                );
              }}
            >
              Import
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export default TiddlerImportDropzone;
