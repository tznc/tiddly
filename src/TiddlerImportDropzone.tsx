import { useEffect, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { toast } from "sonner";

import { importTiddlerFiles } from "./lib/api";
import { filterImportableTiddlerPaths } from "./wiki-import";

interface TiddlerImportDropzoneProps {
  /** Called after at least one dropped tiddler was saved to disk. */
  onImported?: () => void;
}

/**
 * Full-window overlay that imports `.tid` / `.json` files dropped onto the app —
 * including a tiddler dragged in from a TiddlyWiki open in a real browser tab, which
 * browsers hand off to the OS as a real file drop.
 */
function TiddlerImportDropzone({ onImported }: TiddlerImportDropzoneProps) {
  const [isDragging, setIsDragging] = useState(false);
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
            description: "Drop a .tid or .json tiddler file.",
          });
          return;
        }
        void importTiddlerFiles(paths)
          .then((result) => {
            if (result.imported.length > 0) {
              toast.success(
                result.imported.length === 1
                  ? `Imported "${result.imported[0]}"`
                  : `Imported ${result.imported.length} tiddlers`,
              );
              onImportedRef.current?.();
            }
            for (const importError of result.errors) {
              toast.error(`Could not import ${importError.path}`, {
                description: importError.message,
              });
            }
          })
          .catch((error) => {
            toast.error("Import failed", { description: String(error) });
          });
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

  if (!isDragging) {
    return null;
  }

  return (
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
  );
}

export default TiddlerImportDropzone;
