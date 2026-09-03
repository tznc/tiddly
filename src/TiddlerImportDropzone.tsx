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
import { importTiddlerFiles } from "./lib/api";
import { basenameForDisplay, filterImportableTiddlerPaths } from "./wiki-import";

interface TiddlerImportDropzoneProps {
  /** Called after at least one dropped tiddler was saved to disk. */
  onImported?: () => void;
}

async function runImport(paths: string[], onImported: () => void) {
  try {
    const result = await importTiddlerFiles(paths);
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
 * Full-window overlay that imports `.tid` / `.json` / `.ics` files dropped onto the app —
 * including a tiddler dragged in from a TiddlyWiki open in a real browser tab, which
 * browsers hand off to the OS as a real file drop. Dropped content isn't trusted: a `.tid`
 * can carry wikitext macros, embedded HTML/scripts, or (via a JSON plugin-shaped export) a
 * `$:/plugins/...` tiddler that runs arbitrary JS the next time the wiki loads — so importing
 * always goes through a confirmation dialog naming what's about to be written to disk. `.ics`
 * calendar files are imported the same way (one tiddler per event, see tiddly-calendar).
 */
function TiddlerImportDropzone({ onImported }: TiddlerImportDropzoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [pendingPaths, setPendingPaths] = useState<string[] | null>(null);
  const onImportedRef = useRef(onImported);
  onImportedRef.current = onImported;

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
          setIsDragging(true);
          return;
        }
        if (payload.type === "leave") {
          setIsDragging(false);
          return;
        }
        // payload.type === "drop"
        setIsDragging(false);
        const paths = filterImportableTiddlerPaths(payload.paths);
        if (paths.length === 0) {
          toast.error("Nothing to import", {
            description: "Drop a .tid, .json, or .ics file.",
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
      {isDragging ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-50 grid place-items-center border-4 border-dashed border-[color:#1f6f4f] bg-[color:color-mix(in_srgb,#1f6f4f_12%,transparent)]"
        >
          <div className="rounded-2xl bg-[color:color-mix(in_srgb,#ffffff_92%,transparent)] px-6 py-4 text-center shadow-2xl">
            <p className="m-0 text-xs font-bold uppercase tracking-[0.16em] text-[color:#185a40]">
              Drop to import
            </p>
            <p className="mt-1 text-sm text-[color:#6a6760]">.tid or .json tiddler files</p>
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
              This content comes from outside the app and hasn't been checked. A tiddler (or a
              calendar event's description) can contain wikitext macros or embedded scripts that
              run inside your wiki once imported, with the same access as anything else you've
              written — only import files you trust.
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
                void runImport(paths, () => onImportedRef.current?.());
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
