import { useMemo, useState, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader } from "../components/ui/card";
import { Input } from "../components/ui/input";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import {
  ANKI_PROFILE_TAG,
  buildAnkiCsv,
  DEFAULT_PROFILE_DEFAULTS,
  defaultExportFileName,
  parseProfileTiddler,
  profileTitleForName,
  serializeProfile,
  type AnkiExportProfile,
  type AnkiSourceTiddler,
} from "./anki-core";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => { fields: Record<string, unknown> };
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
  };
};

type AnkiExportResult = { outputDir: string; files: string[] };
type AnkiExportBridge = {
  anki_export: (files: Array<{ fileName: string; csvContent: string }>) => Promise<AnkiExportResult>;
};

declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: Partial<AnkiExportBridge> };

function listProfiles(): AnkiExportProfile[] {
  const titles = $tw.wiki.filterTiddlers(`[tag[${ANKI_PROFILE_TAG}]sort[title]]`);
  const profiles: AnkiExportProfile[] = [];
  for (const title of titles) {
    const parsed = parseProfileTiddler(title, $tw.wiki.getTiddlerText(title, ""));
    if (parsed) profiles.push(parsed);
  }
  return profiles;
}

function sourceRowsForFilter(filter: string): AnkiSourceTiddler[] {
  if (!filter.trim()) return [];
  const rows: AnkiSourceTiddler[] = [];
  for (const title of $tw.wiki.filterTiddlers(filter)) {
    const tiddler = $tw.wiki.getTiddler(title);
    if (!tiddler) continue;
    rows.push({ title, fields: tiddler.fields });
  }
  return rows;
}

type ProfileFormState = {
  editingTitle: string | null;
  name: string;
  filter: string;
  deckName: string;
  noteType: string;
  frontField: string;
  backField: string;
  includeTags: boolean;
};

function emptyForm(): ProfileFormState {
  return {
    editingTitle: null,
    name: "",
    filter: "",
    deckName: "",
    noteType: DEFAULT_PROFILE_DEFAULTS.noteType,
    frontField: DEFAULT_PROFILE_DEFAULTS.frontField,
    backField: DEFAULT_PROFILE_DEFAULTS.backField,
    includeTags: DEFAULT_PROFILE_DEFAULTS.includeTags,
  };
}

function formFromProfile(profile: AnkiExportProfile): ProfileFormState {
  return {
    editingTitle: profile.title,
    name: profile.name,
    filter: profile.filter,
    deckName: profile.deckName,
    noteType: profile.noteType,
    frontField: profile.frontField,
    backField: profile.backField,
    includeTags: profile.includeTags,
  };
}

function saveProfile(form: ProfileFormState, existingTitles: string[]): void {
  const title = form.editingTitle ?? profileTitleForName(form.name, existingTitles);
  const profile: AnkiExportProfile = {
    title,
    name: form.name.trim(),
    filter: form.filter.trim(),
    deckName: form.deckName.trim() || form.name.trim(),
    noteType: form.noteType.trim() || DEFAULT_PROFILE_DEFAULTS.noteType,
    frontField: form.frontField.trim() || DEFAULT_PROFILE_DEFAULTS.frontField,
    backField: form.backField.trim() || DEFAULT_PROFILE_DEFAULTS.backField,
    includeTags: form.includeTags,
  };
  const prev = $tw.wiki.getTiddler(title);
  $tw.wiki.addTiddler(
    new $tw.Tiddler(prev, {
      title,
      tags: ANKI_PROFILE_TAG,
      type: "application/json",
      text: serializeProfile(profile),
    }),
  );
}

function deleteProfile(title: string): void {
  $tw.wiki.deleteTiddler(title);
}

async function exportProfiles(profiles: AnkiExportProfile[]): Promise<AnkiExportResult> {
  const bridge = window.__TW_TAURI_BRIDGE__;
  if (!bridge?.anki_export) {
    throw new Error("Anki export bridge is unavailable: window.__TW_TAURI_BRIDGE__.anki_export is missing.");
  }
  const files = profiles.map((profile) => ({
    fileName: defaultExportFileName(profile),
    csvContent: buildAnkiCsv(profile, sourceRowsForFilter(profile.filter)),
  }));
  return bridge.anki_export(files);
}

export const AnkiPage = (): ReactElement => {
  const [profiles, setProfiles] = useState<AnkiExportProfile[]>(() => listProfiles());
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState<ProfileFormState>(emptyForm());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const refresh = (): void => setProfiles(listProfiles());

  const matchedCount = useMemo(
    () => (form.filter.trim() ? sourceRowsForFilter(form.filter).length : 0),
    [form.filter],
  );

  const openCreate = (): void => {
    setForm(emptyForm());
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (profile: AnkiExportProfile): void => {
    setForm(formFromProfile(profile));
    setFormError(null);
    setDialogOpen(true);
  };

  const handleSave = (): void => {
    if (!form.name.trim() || !form.filter.trim()) {
      setFormError("Name and filter are required.");
      return;
    }
    saveProfile(
      form,
      profiles.map((p) => p.title),
    );
    setDialogOpen(false);
    refresh();
  };

  const handleDelete = (title: string): void => {
    if (!window.confirm("Delete this export path?")) return;
    deleteProfile(title);
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(title);
      return next;
    });
    refresh();
  };

  const toggleSelected = (title: string): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(title)) next.delete(title);
      else next.add(title);
      return next;
    });
  };

  const runExport = async (targets: AnkiExportProfile[]): Promise<void> => {
    if (!targets.length || exporting) return;
    setError(null);
    setStatus(null);
    setExporting(true);
    try {
      const result = await exportProfiles(targets);
      const message = `Exported ${result.files.length} CSV file(s) to ${result.outputDir}`;
      setStatus(message);
      window.postMessage({ type: "tiddly:export-complete-toast", message, outputDir: result.outputDir }, "*");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className="mx-auto w-full max-w-[900px] bg-transparent p-4">
      <div className="mb-1 text-lg font-semibold text-foreground">Anki export</div>
      <div className="mb-4 text-sm text-muted-foreground">
        Build export paths — a TiddlyWiki filter mapped to an Anki deck — then export matching notes to CSV for a
        one-way import into Anki.
      </div>

      {error ? (
        <div className="mb-3 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800">{error}</div>
      ) : null}
      {status ? (
        <div className="mb-3 rounded border border-green-200 bg-green-50 p-2 text-xs text-green-800">{status}</div>
      ) : null}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button onClick={openCreate}>New export path</Button>
        <Button
          variant="ghost"
          disabled={exporting || selected.size === 0}
          onClick={() => void runExport(profiles.filter((p) => selected.has(p.title)))}
        >
          Export selected ({selected.size})
        </Button>
        <Button
          variant="ghost"
          disabled={exporting || profiles.length === 0}
          onClick={() => void runExport(profiles)}
        >
          Export all
        </Button>
      </div>

      {profiles.length === 0 ? (
        <div className="text-sm text-muted-foreground">
          No export paths yet. Create one to start syncing notes to Anki.
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {profiles.map((p) => (
            <Card key={p.title}>
              <CardHeader className="flex flex-row items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={selected.has(p.title)}
                    onChange={() => toggleSelected(p.title)}
                    aria-label={`Select ${p.name}`}
                  />
                  <div>
                    <div className="text-sm font-semibold text-foreground">{p.name}</div>
                    <div className="text-xs text-muted-foreground">
                      Deck: {p.deckName} · Note type: {p.noteType}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Button variant="ghost" disabled={exporting} onClick={() => void runExport([p])}>
                    Export
                  </Button>
                  <Button variant="ghost" onClick={() => openEdit(p)}>
                    Edit
                  </Button>
                  <Button variant="ghost" onClick={() => handleDelete(p.title)}>
                    Delete
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <div className="text-xs text-muted-foreground">
                  Filter: <code>{p.filter}</code>
                </div>
                <div className="text-xs text-muted-foreground">
                  Front: {p.frontField} · Back: {p.backField}
                  {p.includeTags ? " · tags included" : ""}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{form.editingTitle ? "Edit export path" : "New export path"}</DialogTitle>
            <DialogDescription>
              Notes matching the filter are exported as Front/Back rows into this deck's CSV.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3">
            {formError ? (
              <div className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800">{formError}</div>
            ) : null}
            <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
              Name
              <Input
                value={form.name}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setForm((f) => ({ ...f, name: value }));
                }}
                placeholder="Spanish vocab"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
              Filter (TiddlyWiki filter selecting source notes)
              <textarea
                className="min-h-[64px] w-full rounded border border-input bg-background px-2 py-1 font-mono text-xs text-foreground"
                value={form.filter}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setForm((f) => ({ ...f, filter: value }));
                }}
                placeholder="[tag[Spanish]]"
              />
              <span className="text-[11px] font-normal text-muted-foreground">
                {form.filter.trim() ? `${matchedCount} tiddler(s) match` : "Enter a filter to preview matches"}
              </span>
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
              Deck name
              <Input
                value={form.deckName}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setForm((f) => ({ ...f, deckName: value }));
                }}
                placeholder={form.name || "Deck name"}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
              Note type
              <Input
                value={form.noteType}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setForm((f) => ({ ...f, noteType: value }));
                }}
              />
            </label>
            <div className="flex gap-3">
              <label className="flex flex-1 flex-col gap-1 text-xs font-semibold text-muted-foreground">
                Front field
                <Input
                  value={form.frontField}
                  onChange={(e) => {
                    const value = e.currentTarget.value;
                    setForm((f) => ({ ...f, frontField: value }));
                  }}
                />
              </label>
              <label className="flex flex-1 flex-col gap-1 text-xs font-semibold text-muted-foreground">
                Back field
                <Input
                  value={form.backField}
                  onChange={(e) => {
                    const value = e.currentTarget.value;
                    setForm((f) => ({ ...f, backField: value }));
                  }}
                />
              </label>
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <input
                type="checkbox"
                checked={form.includeTags}
                onChange={(e) => {
                  const checked = e.currentTarget.checked;
                  setForm((f) => ({ ...f, includeTags: checked }));
                }}
              />
              Include TW tags as Anki tags
            </label>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSave}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
};
