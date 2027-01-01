/**
 * Citation settings: Zotero on this computer, library files, citation style, and the reference
 * list at the end of notes. Sources are kept per wiki by the Rust side; style and reference list
 * are config tiddlers in the wiki.
 */
import { type ReactElement, useCallback, useEffect, useId, useRef, useState } from "react";

import type { CiteSourceStatus, CiteStyle, TauriBridge, ZoteroStatus } from "../../bridge";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { Switch } from "../components/ui/switch";
import { AUTO_BIBLIOGRAPHY_CONFIG, STYLE_CONFIG } from "./config";

export type CiteSettingsApi = Pick<
  TauriBridge,
  | "cite_sources"
  | "cite_add_source"
  | "cite_remove_source"
  | "cite_styles"
  | "zotero_status"
  | "pick_bibliography_files"
>;

export interface SettingsWiki {
  getText(title: string): string;
  setText(title: string, text: string): void;
}

const ZOTERO_SOURCE = "zotero";

const sourceCount = ({ entries, skipped }: CiteSourceStatus): string => {
  const sources = `${entries} ${entries === 1 ? "source" : "sources"}`;
  if (skipped === 0) return sources;
  return `${sources}, ${skipped} ${skipped === 1 ? "entry" : "entries"} skipped (unreadable or without a key)`;
};

function SettingRow({
  label,
  description,
  control,
  htmlFor,
}: {
  label: string;
  description?: string;
  control: ReactElement;
  htmlFor?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-0.5">
        {htmlFor ? (
          <label className="text-sm" htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <p className="text-sm">{label}</p>
        )}
        {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {control}
    </div>
  );
}

export function CitationSettingsDialog({
  api,
  wiki,
  open,
  onOpenChange,
}: {
  api: CiteSettingsApi;
  wiki: SettingsWiki;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): ReactElement {
  const [sources, setSources] = useState<CiteSourceStatus[]>([]);
  const [zotero, setZotero] = useState<ZoteroStatus | null>(null);
  const [styles, setStyles] = useState<CiteStyle[]>([]);
  const [style, setStyle] = useState(() => wiki.getText(STYLE_CONFIG).trim() || "apa");
  const [autoList, setAutoList] = useState(() => wiki.getText(AUTO_BIBLIOGRAPHY_CONFIG).trim() === "yes");
  const [error, setError] = useState<string | null>(null);
  const styleId = useId();
  const errorRef = useRef<HTMLParagraphElement>(null);
  // Added files push the error down, out of the scrolled area. jsdom has no scrollIntoView.
  // The braces matter: Chromium returns a Promise, which React would call as the cleanup.
  useEffect(() => {
    errorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);

  const refresh = useCallback(() => {
    api.cite_sources().then(setSources, (reason: unknown) => setError(String(reason)));
    api.zotero_status().then(setZotero, () => setZotero(null));
  }, [api]);
  useEffect(() => {
    if (!open) return;
    refresh();
    api.cite_styles().then(setStyles, () => setStyles([]));
  }, [api, open, refresh]);

  const run = (work: Promise<CiteSourceStatus[]>) =>
    work.then(
      (next) => {
        setSources(next);
        setError(null);
      },
      (reason: unknown) => setError(String(reason)),
    );

  const zoteroOn = sources.some((source) => source.path === ZOTERO_SOURCE);
  const files = sources.filter((source) => source.path !== ZOTERO_SOURCE);
  const zoteroNote = zotero?.error ?? (zotero ? "Zotero is running with Better BibTeX." : "Checking Zotero…");
  const customStyle = style !== "" && !styles.some((entry) => entry.id === style);

  const addFiles = async () => {
    const failed: string[] = [];
    for (const path of await api.pick_bibliography_files()) {
      await api.cite_add_source(path).then(setSources, (reason: unknown) => failed.push(String(reason)));
    }
    setError(failed.join("\n") || null);
  };

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        className="outline-none sm:max-w-lg"
        // The dialog takes the focus, not its first switch: one more Enter would turn Zotero on.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Citations</DialogTitle>
          <DialogDescription>Where your sources come from and how citations look in this wiki.</DialogDescription>
        </DialogHeader>
        {/* A switch is clickable 12px past its edge: less side room makes the body scroll sideways. */}
        <DialogBody className="-mx-3 scroll-py-1 space-y-5 px-3">
          <section className="space-y-2">
            <h3 className="text-sm font-medium">Zotero</h3>
            <SettingRow
              control={
                <Switch
                  aria-label="Use Zotero on this computer"
                  checked={zoteroOn}
                  onCheckedChange={(on) =>
                    run(on ? api.cite_add_source(ZOTERO_SOURCE) : api.cite_remove_source(ZOTERO_SOURCE)).then(refresh)
                  }
                />
              }
              description={zoteroNote}
              label="Use Zotero on this computer"
            />
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-medium">Library files</h3>
            <p className="text-xs text-muted-foreground">
              BibTeX, BibLaTeX, RIS or CSL-JSON files, for example a Better BibTeX auto-export. They reload when they
              change.
            </p>
            <ul className="space-y-1">
              {files.map((file) => {
                // The name first: two files in one folder differ only at the end of their path.
                const split = Math.max(file.path.lastIndexOf("/"), file.path.lastIndexOf("\\"));
                const name = file.path.slice(split + 1);
                return (
                  <li
                    className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5"
                    key={file.path}
                  >
                    <div className="min-w-0">
                      <div title={file.path}>
                        <p className="text-sm break-all">{name}</p>
                        <p className="text-xs break-all text-muted-foreground">{file.path.slice(0, split)}</p>
                      </div>
                      <p className={file.error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                        {file.error ?? sourceCount(file)}
                      </p>
                    </div>
                    <Button
                      aria-label={`Remove ${name}`}
                      onClick={() => run(api.cite_remove_source(file.path))}
                      variant="ghost"
                    >
                      Remove
                    </Button>
                  </li>
                );
              })}
            </ul>
            <Button onClick={() => void addFiles()}>Add library file…</Button>
            {error ? (
              <p className="text-xs break-words whitespace-pre-line text-destructive" ref={errorRef} role="alert">
                {error}
              </p>
            ) : null}
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-medium">Formatting</h3>
            <SettingRow
              control={
                <NativeSelect
                  size="sm"
                  id={styleId}
                  onChange={(event) => {
                    setStyle(event.target.value);
                    wiki.setText(STYLE_CONFIG, event.target.value);
                  }}
                  value={style}
                >
                  {styles.map((entry) => (
                    <NativeSelectOption key={entry.id} value={entry.id}>
                      {entry.title}
                    </NativeSelectOption>
                  ))}
                  {customStyle ? <NativeSelectOption value={style}>{style}</NativeSelectOption> : null}
                </NativeSelect>
              }
              htmlFor={styleId}
              label="Citation style"
            />
            <SettingRow
              control={
                <Switch
                  aria-label="List references at the end of notes"
                  checked={autoList}
                  onCheckedChange={(on) => {
                    setAutoList(on);
                    wiki.setText(AUTO_BIBLIOGRAPHY_CONFIG, on ? "yes" : "no");
                  }}
                />
              }
              description="Adds the formatted reference list under every note that cites a source."
              label="List references at the end of notes"
            />
          </section>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button className="justify-center">Done</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
