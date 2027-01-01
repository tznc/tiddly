import { useEffect, useRef, useState, type ReactElement } from "react";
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
  DialogTrigger,
} from "../components/ui/dialog";
import { Progress } from "../components/ui/progress";
import { showNotice } from "../lib/notice";
import { noteMenuMore } from "../lib/note-menu-more";
import type { DocWiki } from "./assemble";
import { withCitations, type CiteBridge } from "./citations";
import { drawPicture, redrawForLatex, requestWithDrawings } from "./drawings";
import {
  defaultTargets,
  exportsFolder,
  failuresFirst,
  freeStem,
  runSummary,
  targetLabel,
  toggleTarget,
} from "./export-core";
import { DATA_TARGETS, tiddlerData } from "./tiddler-data";

type DocsBridge = CiteBridge & {
  docs_formats: () => Promise<DocTarget[]>;
  docs_export: (request: DocRequest, targets: string[], folder: string, fileStem: string) => Promise<DocExportResult[]>;
  docs_save_data: (target: string, data: string, folder: string, fileStem: string) => Promise<DocExportResult>;
  tw_get_status: () => Promise<{ wikiRootPath: string }>;
  pick_folder: () => Promise<string | null>;
  open_directory: (path: string) => Promise<void>;
};

type FieldStrings = { getFieldStrings(options: { exclude: string[] }): Record<string, string> };

declare const $tw: { wiki: DocWiki };

const bridge = (): DocsBridge => {
  const found = (window as Window & { __TW_TAURI_BRIDGE__?: Partial<DocsBridge> }).__TW_TAURI_BRIDGE__;
  if (!found || typeof found.docs_export !== "function") {
    throw new Error("Export is unavailable: the docs bridge is missing.");
  }
  return found as DocsBridge;
};

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The sync adaptor adds these to each tiddler; they are not the note's own fields. */
const SYNC_FIELDS = ["bag", "revision"];

/** A wiki without this module has the Documents plugin turned off. */
const DOCS_MODULE = "$:/plugins/tiddly-app-docs/docs.js";

const PRIMARY = "border-primary bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground";

type Destination = "wiki" | "choose";
type Progress = { label: string; done: number; total: number };

type FormatButtonsProps = {
  legend: string;
  hint?: string;
  ids: string[];
  selected: string[];
  disabled: boolean;
  onToggle: (id: string) => void;
};

function FormatButtons({ legend, hint, ids, selected, disabled, onToggle }: FormatButtonsProps): ReactElement {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">
        {legend}
        {hint && <span className="font-normal text-muted-foreground"> {hint}</span>}
      </legend>
      <div className="flex flex-wrap gap-2">
        {ids.map((id) => (
          <Button
            key={id}
            type="button"
            aria-pressed={selected.includes(id)}
            className={selected.includes(id) ? PRIMARY : ""}
            disabled={disabled}
            onClick={() => onToggle(id)}
          >
            {targetLabel(id)}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}

function ExportForm({ titles }: { titles: string[] }): ReactElement {
  const [formats, setFormats] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [wikiFolder, setWikiFolder] = useState<string | null>(null);
  const [destination, setDestination] = useState<Destination>("wiki");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [results, setResults] = useState<DocExportResult[] | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  // Set when a run ends.
  const [summary, setSummary] = useState<{ text: string; files: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = useRef(true);
  const many = titles.length > 1;
  // One note can name its own formats; a list of notes starts from the default.
  const own = many ? null : titles[0];

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    Promise.all([bridge().docs_formats(), bridge().tw_get_status()])
      .then(([targets, status]) => {
        if (!live) return;
        const ids = targets.map((t) => t.id);
        setFormats(ids);
        const fields = own === null ? {} : ($tw.wiki.getTiddler(own)?.fields ?? {});
        setSelected(defaultTargets(fields, [...ids, ...DATA_TARGETS]));
        setWikiFolder(exportsFolder(status.wikiRootPath));
      })
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [own]);

  const running = progress !== null;
  const choice = {
    selected,
    disabled: running,
    onToggle: (id: string) => setSelected(toggleTarget(selected, id, [...formats, ...DATA_TARGETS])),
  };
  const count = selected.length;
  const files = count * titles.length;

  const saveData = async (title: string, target: string, folder: string, stem: string): Promise<DocExportResult> => {
    try {
      const tiddler = $tw.wiki.getTiddler(title) as FieldStrings | undefined;
      if (!tiddler) throw new Error(`“${title}” is not saved yet.`);
      const data = tiddlerData(tiddler.getFieldStrings({ exclude: SYNC_FIELDS }), target);
      return await bridge().docs_save_data(target, data, folder, stem);
    } catch (e) {
      return { target, path: null, error: message(e) };
    }
  };

  const run = async () => {
    setError(null);
    setResults(null);
    setSummary(null);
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
    const done: DocExportResult[] = [];
    const documentStems = new Set<string>();
    const dataStems = new Set<string>();
    // In a list of notes, each error must say which note it is about.
    const add = (title: string, results: DocExportResult[]) => {
      done.push(...results.map((r) => (many && r.error ? { ...r, error: `${title}: ${r.error}` } : r)));
      setResults([...done]);
    };
    // Closing the dialog stops a list of notes; a single note's export goes on.
    const closed = () => many && !open.current;
    let cut = false;
    // The formats of a single note that an error stopped before they were written.
    let unwritten: string[] = [];
    try {
      notes: for (const [note, title] of titles.entries()) {
        if ((cut = closed())) break;
        const step = (id: string, index: number) =>
          setProgress({
            label: many ? `${title} as ${targetLabel(id)} (note ${note + 1} of ${titles.length})` : targetLabel(id),
            done: note * count + index,
            total: files,
          });
        // The format that is being written: a note that fails has no file for it or for those after it.
        let current = 0;
        try {
          // Needs no drawing: it gives the name for the files.
          const named = await requestWithDrawings($tw.wiki, title, null);
          let pictured: DocRequest | null = null;
          const documentStem = freeStem(documentStems, named.title ?? title);
          const dataStem = freeStem(dataStems, title);
          // One format per call, so the progress bar moves between formats.
          for (const [index, id] of selected.entries()) {
            if ((cut = closed())) break notes;
            current = index;
            step(id, index);
            if (DATA_TARGETS.includes(id)) {
              add(title, [await saveData(title, id, target, dataStem)]);
            } else {
              pictured ??= await requestWithDrawings($tw.wiki, title, drawPicture);
              const request = id === "latex" ? await redrawForLatex(pictured) : pictured;
              const cited = await withCitations($tw.wiki, bridge(), request, id);
              add(title, await bridge().docs_export(cited, [id], target, documentStem));
            }
          }
        } catch (e) {
          if (!many) {
            unwritten = selected.slice(current);
            throw e;
          }
          const missing = selected.slice(current).map(targetLabel).join(", ");
          const name = count > 1 ? `${title} (${missing})` : title;
          add(name, [{ target: title, path: null, error: message(e) }]);
        }
      }
      setFolder(target);
    } catch (e) {
      setError(message(e));
    } finally {
      setProgress(null);
    }
    const text = runSummary(done, files);
    setSummary({ text, files });
    // The dialog that would show the end of the run is gone.
    if (!open.current) {
      const saved = done.filter((r) => !r.error).length;
      const failed = [...done.filter((r) => r.error).map((r) => r.target), ...unwritten];
      let notice = `Export finished: ${text}`;
      if (cut) notice = `Export stopped: ${saved} of ${files} files saved`;
      else if (!many && failed.length)
        notice = `Export of “${titles[0]}” failed: ${failed.map(targetLabel).join(", ")}`;
      else if (!many) notice = `Export of “${titles[0]}” finished: ${text}`;
      showNotice({ text: notice });
    }
  };

  // The one or two files of a single note are all in sight: the count is for screen readers only.
  const countShown = summary !== null && (many || summary.files > 2);

  return (
    <>
      <DialogBody className="flex flex-col gap-4 pb-3">
        <FormatButtons legend="Document" ids={formats} {...choice} />
        <FormatButtons
          legend="TiddlyWiki data"
          hint="keeps every field; TID and JSON can be imported again"
          ids={DATA_TARGETS}
          {...choice}
        />
        <fieldset className="flex flex-col gap-2 text-sm" disabled={running}>
          <legend className="mb-2 text-sm font-medium">Save to</legend>
          <label className="flex min-w-0 items-center gap-2">
            <input
              type="radio"
              name="docs-destination"
              checked={destination === "wiki"}
              onChange={() => setDestination("wiki")}
            />
            <span className="min-w-0 break-all">The wiki's exports folder{wikiFolder ? ` (${wikiFolder})` : ""}</span>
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
            <span className="min-w-0 break-all">Exporting {progress.label}…</span>
            <Progress className="h-2 bg-primary/20" value={(progress.done / Math.max(progress.total, 1)) * 100} />
          </div>
        )}
        {/* Always there: a screen reader can miss a status region that arrives with its text. */}
        <p role="status" className={countShown ? "text-sm font-medium" : "sr-only"}>
          {summary?.text}
        </p>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {results && (
          <ul className="flex flex-col gap-1 text-sm">
            {(summary ? failuresFirst(results) : results).map((r, index) => (
              <li key={index} className="flex min-w-0 items-start gap-2">
                {r.error ? (
                  <CircleAlert className="mt-0.5 text-destructive" aria-label="Failed" />
                ) : (
                  <CircleCheck className="mt-0.5 text-emerald-600" aria-label="Saved" />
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
            <FolderOpen aria-hidden="true" />
            Open folder
          </Button>
        )}
        <Button
          type="button"
          className={`justify-center ${PRIMARY}`}
          disabled={running || count === 0 || !wikiFolder}
          onClick={run}
        >
          {files === 0 ? "Export" : `Export ${files} ${files === 1 ? "file" : "files"}`}
        </Button>
      </DialogFooter>
    </>
  );
}

/** View toolbar button: exports this tiddler (or document tiddler) through Weavon. */
export function ExportButton({ title }: { title: string }): ReactElement {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {/* Radix gives the focus back to the trigger only. */}
      <DialogTrigger asChild>
        <Button
          ref={trigger}
          type="button"
          variant="ghost"
          aria-label="Export"
          title="Export as PDF, Word, TID…"
          className="tc-btn-invisible !border-0 !bg-transparent !shadow-none"
        >
          <FileDown aria-hidden="true" />
        </Button>
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-lg"
        onCloseAutoFocus={(event) => {
          const more = noteMenuMore(trigger.current);
          if (!more) return;
          event.preventDefault();
          more.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>Export · {title}</DialogTitle>
          <DialogDescription>Transclusions are included as they appear in the wiki.</DialogDescription>
        </DialogHeader>
        {open && <ExportForm titles={[title]} />}
      </DialogContent>
    </Dialog>
  );
}

/** All page button: exports each listed note to its own files. */
export function ExportNotesButton({ titles }: { titles: string[] }): ReactElement | null {
  // The notes listed when the dialog opened: the list behind it can change.
  const [chosen, setChosen] = useState<string[] | null>(null);
  if (!$tw.wiki.getTiddler(DOCS_MODULE)) return null;
  const count = chosen?.length ?? 0;
  return (
    <Dialog open={chosen !== null} onOpenChange={(open) => setChosen(open ? titles : null)}>
      <DialogTrigger asChild>
        <Button type="button" className="h-8" disabled={titles.length === 0}>
          <FileDown aria-hidden="true" />
          Export these notes
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Export {count} {count === 1 ? "note" : "notes"}
          </DialogTitle>
          <DialogDescription>
            Each note gets its own files. Transclusions are included as they appear in the wiki.
          </DialogDescription>
        </DialogHeader>
        {chosen && <ExportForm titles={chosen} />}
      </DialogContent>
    </Dialog>
  );
}
