import { useEffect, useState, type ReactElement } from "react";
import { CircleAlert, CircleCheck, FileDown, FolderOpen } from "lucide-react";

import type { DocExportResult, DocRequest, DocTarget } from "../../../lib/api";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { Progress } from "../components/ui/progress";
import { buildDocRequest, type DocWiki } from "./assemble";
import {
  defaultTargets,
  exportsFolder,
  targetLabel,
  toggleTarget,
} from "./export-core";

type DocsBridge = {
  docs_formats: () => Promise<DocTarget[]>;
  docs_export: (
    request: DocRequest,
    targets: string[],
    folder: string,
    fileStem: string,
  ) => Promise<DocExportResult[]>;
  tw_get_status: () => Promise<{ wikiRootPath: string }>;
  pick_folder: () => Promise<string | null>;
  open_directory: (path: string) => Promise<void>;
};

declare const $tw: { wiki: DocWiki };

const bridge = (): DocsBridge => {
  const found = (
    window as Window & { __TW_TAURI_BRIDGE__?: Partial<DocsBridge> }
  ).__TW_TAURI_BRIDGE__;
  if (!found || typeof found.docs_export !== "function") {
    throw new Error("Export is unavailable: the docs bridge is missing.");
  }
  return found as DocsBridge;
};

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

type Destination = "wiki" | "choose";
type Progress = { target: string; done: number; total: number };

function ExportForm({ title }: { title: string }): ReactElement {
  const [formats, setFormats] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [wikiFolder, setWikiFolder] = useState<string | null>(null);
  const [destination, setDestination] = useState<Destination>("wiki");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [results, setResults] = useState<DocExportResult[] | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all([bridge().docs_formats(), bridge().tw_get_status()])
      .then(([targets, status]) => {
        if (!live) return;
        const ids = targets.map((t) => t.id);
        setFormats(ids);
        setSelected(
          defaultTargets($tw.wiki.getTiddler(title)?.fields ?? {}, ids),
        );
        setWikiFolder(exportsFolder(status.wikiRootPath));
      })
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [title]);

  const running = progress !== null;
  const count = selected.length;

  const run = async () => {
    setError(null);
    setResults(null);
    let target = wikiFolder;
    if (destination === "choose") {
      try {
        target = await bridge().pick_folder();
      } catch (e) {
        setError(message(e));
        return;
      }
    }
    if (!target) return;
    try {
      const request = buildDocRequest($tw.wiki, title);
      const done: DocExportResult[] = [];
      // One format per call, so the progress bar moves between formats.
      for (const [index, id] of selected.entries()) {
        setProgress({ target: id, done: index, total: count });
        done.push(
          ...(await bridge().docs_export(
            request,
            [id],
            target,
            request.title ?? title,
          )),
        );
        setResults([...done]);
      }
      setFolder(target);
    } catch (e) {
      setError(message(e));
    } finally {
      setProgress(null);
    }
  };

  return (
    <>
      <DialogBody className="flex flex-col gap-4 py-2">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">Formats</legend>
          <div className="flex flex-wrap gap-2">
            {formats.map((id) => (
              <Button
                key={id}
                type="button"
                aria-pressed={selected.includes(id)}
                className={
                  selected.includes(id)
                    ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90"
                    : ""
                }
                disabled={running}
                onClick={() => setSelected(toggleTarget(selected, id, formats))}
              >
                {targetLabel(id)}
              </Button>
            ))}
          </div>
        </fieldset>
        <fieldset className="flex flex-col gap-2 text-sm" disabled={running}>
          <legend className="mb-2 text-sm font-medium">Save to</legend>
          <label className="flex min-w-0 items-center gap-2">
            <input
              type="radio"
              name="docs-destination"
              checked={destination === "wiki"}
              onChange={() => setDestination("wiki")}
            />
            <span className="min-w-0 break-all">
              The wiki's exports folder{wikiFolder ? ` (${wikiFolder})` : ""}
            </span>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="docs-destination"
              checked={destination === "choose"}
              onChange={() => setDestination("choose")}
            />
            Choose a folder…
          </label>
        </fieldset>
        {progress && (
          <div className="flex flex-col gap-1 text-sm" role="status">
            <span>Exporting {targetLabel(progress.target)}…</span>
            <Progress
              className="h-2 bg-primary/20"
              value={(progress.done / Math.max(progress.total, 1)) * 100}
            />
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {results && (
          <ul className="flex flex-col gap-1 text-sm">
            {results.map((r) => (
              <li key={r.target} className="flex min-w-0 items-start gap-2">
                {r.error ? (
                  <CircleAlert
                    className="mt-0.5 size-4 shrink-0 text-destructive"
                    aria-label="Failed"
                  />
                ) : (
                  <CircleCheck
                    className="mt-0.5 size-4 shrink-0 text-emerald-600"
                    aria-label="Saved"
                  />
                )}
                <span className="min-w-0 break-all">{r.error ?? r.path}</span>
              </li>
            ))}
          </ul>
        )}
      </DialogBody>
      <DialogFooter>
        {results && folder && (
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              bridge()
                .open_directory(folder)
                .catch((e) => setError(message(e)))
            }
          >
            <FolderOpen className="size-4" aria-hidden="true" />
            Open folder
          </Button>
        )}
        <Button
          type="button"
          className="justify-center"
          disabled={running || count === 0 || !wikiFolder}
          onClick={run}
        >
          {count === 0
            ? "Export"
            : `Export ${count} ${count === 1 ? "file" : "files"}`}
        </Button>
      </DialogFooter>
    </>
  );
}

/** View toolbar button: exports this tiddler (or document tiddler) through Weavon. */
export function ExportButton({ title }: { title: string }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        type="button"
        variant="ghost"
        aria-label="Export"
        title="Export as PDF, Word, LaTeX…"
        className="tc-btn-invisible !border-0 !bg-transparent !shadow-none"
        onClick={() => setOpen(true)}
      >
        <FileDown className="size-4" aria-hidden="true" />
      </Button>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Export · {title}</DialogTitle>
          <DialogDescription>
            Transclusions are included as they appear in the wiki.
          </DialogDescription>
        </DialogHeader>
        {open && <ExportForm title={title} />}
      </DialogContent>
    </Dialog>
  );
}
