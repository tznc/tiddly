/** The workshop's side panels: files, sample notes, settings and the console. */
import { type ReactElement, useEffect, useRef } from "react";
import { Button } from "../components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "../components/ui/field";
import { Input } from "../components/ui/input";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { type Asset, ASSET_ACCEPT, readAsset } from "./assets";
import type { Draft, SampleNote } from "./drafts";
import { widgetName } from "./pack";
import type { LogEntry } from "./preview";

export const NAME_LIMIT = 80;
export const nameOf = ({ name }: Draft) => name.trim() || "Untitled plugin";

type Change = (change: Partial<Draft>) => void;

/** Reads dropped files. A file with the name of an existing one replaces it. */
export const addFiles = async (assets: Asset[], files: File[]) => {
  const results = await Promise.allSettled(files.map(readAsset));
  const byName = new Map(assets.map((asset) => [asset.name, asset]));
  const errors: string[] = [];
  for (const result of results) {
    if (result.status === "fulfilled") byName.set(result.value.name, result.value);
    else errors.push(String((result.reason as Error)?.message ?? result.reason));
  }
  return { assets: [...byName.values()], errors };
};

const isImage = ({ type }: Asset) => type.startsWith("image/");
const imageSource = ({ type, text }: Asset) =>
  type === "image/svg+xml" ? `data:${type},${encodeURIComponent(text)}` : `data:${type};base64,${text}`;

const usage = (asset: Asset) =>
  asset.type === "text/css" ? "Applies by itself" : `assets[${JSON.stringify(asset.name)}]`;

export const FilesPanel = ({
  assets,
  onChange,
  onAdd,
}: {
  assets: Asset[];
  onChange: Change;
  onAdd: (files: File[]) => void;
}): ReactElement => {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-center justify-between gap-3">
        <p className="m-0 text-sm text-muted-foreground">Drop images, sounds, stylesheets or data anywhere here.</p>
        <Button className="shrink-0" onClick={() => picker.current?.click()}>
          Add files
        </Button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          accept={ASSET_ACCEPT}
          aria-label="Files to add"
          onChange={(event) => {
            onAdd(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
      </div>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {assets.map((asset) => (
          <li key={asset.name} className="flex items-center gap-3 rounded-md border border-border p-2">
            {isImage(asset) && <img src={imageSource(asset)} alt="" className="size-9 rounded object-contain" />}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{asset.name}</div>
              <code className="block truncate text-xs text-muted-foreground">{usage(asset)}</code>
            </div>
            <Button
              variant="ghost"
              aria-label={`Remove ${asset.name}`}
              onClick={() => onChange({ assets: assets.filter((other) => other !== asset) })}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
};

export const NotesPanel = ({ notes, onChange }: { notes: SampleNote[]; onChange: Change }): ReactElement => {
  const edit = (index: number, change: Partial<SampleNote>) =>
    onChange({ notes: notes.map((note, at) => (at === index ? { ...note, ...change } : note)) });
  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-center justify-between gap-3">
        <p className="m-0 text-sm text-muted-foreground">
          The preview starts with these notes. Notes your plugin saves are not listed here, and a change here or Reset
          notes removes them.
        </p>
        <Button className="shrink-0" onClick={() => onChange({ notes: [...notes, { title: "", tags: "", text: "" }] })}>
          Add note
        </Button>
      </div>
      {notes.map((note, index) => (
        <fieldset key={index} className="m-0 flex min-w-0 flex-col gap-2 rounded-md border border-border p-2">
          <legend className="sr-only">{`Sample note ${index + 1}`}</legend>
          <div className="flex gap-2">
            <Input
              aria-label="Title"
              placeholder="Title"
              value={note.title}
              onChange={(event) => edit(index, { title: event.target.value })}
            />
            <Input
              aria-label="Tags"
              placeholder="Tags"
              value={note.tags}
              onChange={(event) => edit(index, { tags: event.target.value })}
            />
            <Button
              variant="ghost"
              aria-label={`Remove note ${note.title || index + 1}`}
              onClick={() => onChange({ notes: notes.filter((_, at) => at !== index) })}
            >
              Remove
            </Button>
          </div>
          <Textarea
            aria-label="Text"
            placeholder="Text"
            rows={2}
            value={note.text}
            onChange={(event) => edit(index, { text: event.target.value })}
          />
        </fieldset>
      ))}
    </div>
  );
};

export const SettingsPanel = ({ draft, onChange }: { draft: Draft; onChange: Change }): ReactElement => (
  <FieldGroup className="p-3">
    <Field>
      <FieldLabel htmlFor="workshop-name">Name</FieldLabel>
      <Input
        id="workshop-name"
        maxLength={NAME_LIMIT}
        value={draft.name}
        onChange={(event) => onChange({ name: event.target.value })}
      />
    </Field>
    <Field>
      <FieldLabel htmlFor="workshop-description">Description</FieldLabel>
      <Input
        id="workshop-description"
        value={draft.description}
        onChange={(event) => onChange({ description: event.target.value })}
      />
    </Field>
    <Field>
      <FieldLabel htmlFor="workshop-attributes">Attributes in the preview</FieldLabel>
      <Input
        id="workshop-attributes"
        placeholder='tag="Book"'
        value={draft.attributes ?? ""}
        onChange={(event) => onChange({ attributes: event.target.value })}
      />
    </Field>
    <Field orientation="horizontal">
      <FieldLabel htmlFor="workshop-sidebar">Show in the sidebar</FieldLabel>
      <Switch
        id="workshop-sidebar"
        checked={draft.sidebar}
        onCheckedChange={(sidebar: boolean) => onChange({ sidebar })}
      />
    </Field>
    <FieldDescription>
      To show it inside a note, write <code>{`<$${widgetName(draft.slug)}/>`}</code>
    </FieldDescription>
  </FieldGroup>
);

const LEVEL_CLASS: Record<string, string> = { error: "text-destructive", warn: "text-(--color-attention)" };

export const Console = ({ logs, onClear }: { logs: LogEntry[]; onClear: () => void }): ReactElement => {
  const list = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  useEffect(() => {
    if (list.current && following.current) list.current.scrollTop = list.current.scrollHeight;
  }, [logs]);
  return (
    <section
      aria-label="Console"
      // Below md an empty console is only its title row.
      className={`flex shrink-0 flex-col border-t border-border md:h-40 ${logs.length > 0 ? "h-40" : ""}`}
    >
      <div className="flex items-center justify-between px-3 py-1 text-xs font-medium text-muted-foreground">
        Console
        <Button
          variant="ghost"
          className="min-h-[24px] px-2 py-0.5 text-xs"
          disabled={logs.length === 0}
          onClick={onClear}
        >
          Clear
        </Button>
      </div>
      <ol
        ref={list}
        role="log"
        onScroll={({ currentTarget: { scrollTop, scrollHeight, clientHeight } }) => {
          // Stays where the reader scrolled to, until they come back to the end.
          following.current = scrollHeight - scrollTop - clientHeight < 8;
        }}
        className="m-0 min-h-0 flex-1 list-none overflow-y-auto px-3 pb-2 font-mono text-xs"
      >
        {logs.map(({ id, level, text, count }) => (
          <li
            key={id}
            data-level={level}
            className={`whitespace-pre-wrap break-words py-0.5 ${LEVEL_CLASS[level] ?? ""}`}
          >
            {text}
            {count > 1 && <span className="ml-2 text-muted-foreground">×{count}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
};
