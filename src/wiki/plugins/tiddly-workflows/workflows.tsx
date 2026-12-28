import { useEffect, useMemo, useState, useSyncExternalStore, type ReactElement } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader } from "../components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";

import { takeNewRequest } from "../lib/note-types";
import {
  ACTION_TYPES,
  ACTION_TYPE_LABELS,
  defaultActionFor,
  emptyWorkflow,
  FIELD_ENABLED,
  parseWorkflowTiddler,
  PLACEHOLDER_HINT,
  TRIGGER_LABELS,
  TRIGGER_TYPES,
  triggerSummary,
  WORKFLOW_TAG,
  workflowToFields,
  type WorkflowAction,
  type WorkflowActionType,
  type WorkflowDefinition,
} from "./shared";

/** The Workflow kind in the New… menu sets this tiddler. */
export const NEW_WORKFLOW_TITLE = "$:/temp/tiddly-workflows/new";

export interface WikiTiddler {
  getFieldStrings(): Record<string, string>;
}

export interface WorkflowWiki {
  filterTiddlers(filter: string): string[];
  getTiddler(title: string): WikiTiddler | undefined;
  addTiddler(tiddler: unknown): void;
  deleteTiddler(title: string): void;
}

export interface WorkflowRunRecord {
  id: number;
  workflowTitle: string;
  startedAt: string;
  finishedAt: string;
  status: "success" | "error";
  message: string;
  actionsRun: number;
}

type WorkflowBridge = {
  workflow_run_now: (title: string) => Promise<WorkflowRunRecord>;
  workflow_history: (title?: string, limit?: number) => Promise<WorkflowRunRecord[]>;
  workflow_subscribe: (
    onRunCompleted: (payload: { wikiId: string; workflowTitle: string; status: string }) => void,
  ) => () => void;
};

declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: Partial<WorkflowBridge> };

// ─── Live-refresh store ────────────────────────────────────────────────────
// The wrapping TW widget (index.ts) bumps this on every relevant `refresh()`
// call from TiddlyWiki's own change-tracking, so the page re-reads `$tw.wiki`
// whenever a workflow tiddler changes -- including the background scheduler's
// auto-triggered runs, once they sync back down from disk.

let version = 0;
const listeners = new Set<() => void>();

export function notifyWorkflowsChanged(): void {
  version += 1;
  listeners.forEach((listener) => listener());
}

function subscribeVersion(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getVersionSnapshot(): number {
  return version;
}

function useWorkflowsVersion(): number {
  return useSyncExternalStore(subscribeVersion, getVersionSnapshot, getVersionSnapshot);
}

// ─── Data access ───────────────────────────────────────────────────────────

interface WorkflowRow {
  title: string;
  fields: Record<string, string>;
  definition: WorkflowDefinition;
}

function listWorkflows(wiki: WorkflowWiki): WorkflowRow[] {
  const titles = wiki.filterTiddlers(`[tag[${WORKFLOW_TAG}]!has[draft.of]sort[title]]`);
  return titles.map((title) => {
    const fields = { ...wiki.getTiddler(title)?.getFieldStrings(), title };
    return { title, fields, definition: parseWorkflowTiddler(fields) };
  });
}

function requireBridge(): WorkflowBridge {
  const bridge = window.__TW_TAURI_BRIDGE__;
  if (!bridge?.workflow_run_now || !bridge.workflow_history || !bridge.workflow_subscribe) {
    throw new Error("Workflow bridge is unavailable: window.__TW_TAURI_BRIDGE__ is missing workflow APIs.");
  }
  return bridge as WorkflowBridge;
}

function errorMessage(prefix: string, error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  return `${prefix}: ${detail}`;
}

// ─── Presentational bits ───────────────────────────────────────────────────

function StatusBadge({ definition }: { definition: WorkflowDefinition }): ReactElement {
  if (!definition.lastStatus) {
    return <Badge className="bg-muted text-muted-foreground">never run</Badge>;
  }
  return definition.lastStatus === "success" ? (
    <Badge className="bg-success/15 text-success">success</Badge>
  ) : (
    <Badge className="bg-destructive/15 text-destructive">error</Badge>
  );
}

interface ActionRowProps {
  action: WorkflowAction;
  onChange: (next: WorkflowAction) => void;
  onRemove: () => void;
  onMove: (direction: -1 | 1) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
}

function ActionRow({ action, onChange, onRemove, onMove, canMoveUp, canMoveDown }: ActionRowProps): ReactElement {
  const setType = (type: WorkflowActionType) => {
    const next = defaultActionFor(type);
    next.title = action.title;
    if ("text" in next && "text" in action) next.text = action.text ?? "";
    onChange(next);
  };
  const setTitle = (title: string) => onChange({ ...action, title });

  return (
    <div className="rounded-md border border-border p-2">
      <div className="mb-2 flex items-center gap-2">
        <select
          className="rounded border border-input bg-background px-2 py-1 text-xs"
          value={action.type}
          onChange={(event) => setType(event.currentTarget.value as WorkflowActionType)}
        >
          {ACTION_TYPES.map((type) => (
            <option key={type} value={type}>
              {ACTION_TYPE_LABELS[type]}
            </option>
          ))}
        </select>
        <div className="flex-1" />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Move up"
          disabled={!canMoveUp}
          onClick={() => onMove(-1)}
        >
          <ArrowUp aria-hidden />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Move down"
          disabled={!canMoveDown}
          onClick={() => onMove(1)}
        >
          <ArrowDown aria-hidden />
        </Button>
        <Button type="button" variant="ghost" className="h-6 px-2 text-xs text-destructive" onClick={onRemove}>
          Remove
        </Button>
      </div>
      <div className="grid gap-1.5">
        <Input
          placeholder="Tiddler title"
          value={action.title}
          onChange={(event) => setTitle(event.currentTarget.value)}
        />
        {action.type === "createTiddler" && (
          <>
            <textarea
              className="min-h-16 rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-sm"
              placeholder="Text"
              value={action.text ?? ""}
              onChange={(event) => onChange({ ...action, text: event.currentTarget.value })}
            />
            <Input
              placeholder="Tags (space-separated, optional)"
              value={action.tags ?? ""}
              onChange={(event) => onChange({ ...action, tags: event.currentTarget.value })}
            />
          </>
        )}
        {action.type === "appendText" && (
          <>
            <textarea
              className="min-h-16 rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-sm"
              placeholder="Text to append"
              value={action.text}
              onChange={(event) => onChange({ ...action, text: event.currentTarget.value })}
            />
            <Input
              placeholder="Separator (default: newline)"
              value={action.separator ?? ""}
              onChange={(event) => onChange({ ...action, separator: event.currentTarget.value })}
            />
          </>
        )}
        {action.type === "setField" && (
          <div className="flex gap-1.5">
            <Input
              placeholder="Field name"
              value={action.field}
              onChange={(event) => onChange({ ...action, field: event.currentTarget.value })}
            />
            <Input
              placeholder="Value"
              value={action.value}
              onChange={(event) => onChange({ ...action, value: event.currentTarget.value })}
            />
          </div>
        )}
        {action.type === "addTag" && (
          <Input
            placeholder="Tag to add"
            value={action.tag}
            onChange={(event) => onChange({ ...action, tag: event.currentTarget.value })}
          />
        )}
      </div>
    </div>
  );
}

interface EditorDialogProps {
  wiki: WorkflowWiki;
  Tiddler: new (...args: unknown[]) => unknown;
  editing: WorkflowRow | null;
  onClose: () => void;
}

function WorkflowEditorDialog({ wiki, Tiddler, editing, onClose }: EditorDialogProps): ReactElement {
  const [draft, setDraft] = useState<WorkflowDefinition>(() => (editing ? editing.definition : emptyWorkflow()));
  const [titleError, setTitleError] = useState<string | null>(null);
  // Text while editing, so the field can be empty. Save checks and converts it.
  const [interval, setIntervalText] = useState(() => String(draft.intervalMinutes));
  const [intervalError, setIntervalError] = useState<string | null>(null);
  const isNew = !editing;

  useEffect(() => {
    const next = editing ? editing.definition : emptyWorkflow();
    setDraft(next);
    setTitleError(null);
    setIntervalText(String(next.intervalMinutes));
    setIntervalError(null);
  }, [editing]);

  const save = () => {
    const trimmedTitle = draft.title.trim();
    if (!trimmedTitle) {
      setTitleError("Title is required.");
      return;
    }
    if (isNew && wiki.getTiddler(trimmedTitle)) {
      setTitleError("A tiddler with this title already exists.");
      return;
    }
    const minutes = Number(interval);
    const validMinutes = Number.isInteger(minutes) && minutes >= 1;
    if (draft.trigger === "interval" && !validMinutes) {
      setIntervalError("Enter a whole number of minutes, 1 or more.");
      return;
    }
    const existingFields = editing?.fields ?? {};
    const intervalMinutes = validMinutes ? minutes : draft.intervalMinutes;
    const fields = workflowToFields({ ...draft, title: trimmedTitle, intervalMinutes }, existingFields);
    wiki.addTiddler(new Tiddler(fields));
    onClose();
  };

  const addAction = () =>
    setDraft((prev) => ({ ...prev, actions: [...prev.actions, defaultActionFor("createTiddler")] }));
  const updateAction = (index: number, next: WorkflowAction) =>
    setDraft((prev) => ({ ...prev, actions: prev.actions.map((action, i) => (i === index ? next : action)) }));
  const removeAction = (index: number) =>
    setDraft((prev) => ({ ...prev, actions: prev.actions.filter((_, i) => i !== index) }));
  const moveAction = (index: number, direction: -1 | 1) =>
    setDraft((prev) => {
      const next = [...prev.actions];
      const target = index + direction;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, actions: next };
    });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isNew ? "New workflow" : `Edit: ${editing.title}`}</DialogTitle>
        </DialogHeader>
        <DialogBody className="grid gap-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-muted-foreground">Title</label>
            <Input
              value={draft.title}
              disabled={!isNew}
              onChange={(event) => {
                const title = event.currentTarget.value;
                setDraft((prev) => ({ ...prev, title }));
              }}
              placeholder="Daily Standup Reminder"
            />
            {titleError && <p className="mt-1 text-xs text-destructive">{titleError}</p>}
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(event) => {
                const enabled = event.currentTarget.checked;
                setDraft((prev) => ({ ...prev, enabled }));
              }}
            />
            Enabled
          </label>

          <div className="*:w-full">
            <label className="mb-1 block text-xs font-semibold text-muted-foreground">Trigger</label>
            <NativeSelect
              value={draft.trigger}
              onChange={(event) => {
                const trigger = event.currentTarget.value as WorkflowDefinition["trigger"];
                setDraft((prev) => ({ ...prev, trigger }));
              }}
            >
              {TRIGGER_TYPES.map((trigger) => (
                <NativeSelectOption key={trigger} value={trigger}>
                  {TRIGGER_LABELS[trigger]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>

          {draft.trigger === "interval" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-muted-foreground">Interval (minutes)</label>
              <Input
                type="number"
                min={1}
                value={interval}
                onChange={(event) => {
                  setIntervalText(event.currentTarget.value);
                  setIntervalError(null);
                }}
              />
              {intervalError && <p className="mt-1 text-xs text-destructive">{intervalError}</p>}
            </div>
          )}
          {draft.trigger === "daily" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-muted-foreground">Time of day</label>
              <Input
                type="time"
                value={draft.dailyTime}
                onChange={(event) => {
                  const dailyTime = event.currentTarget.value;
                  setDraft((prev) => ({ ...prev, dailyTime }));
                }}
              />
            </div>
          )}
          {draft.trigger === "onSave" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-muted-foreground">Filter</label>
              <Input
                value={draft.onSaveFilter}
                placeholder="Exact tiddler title, or tag:SomeTag"
                onChange={(event) => {
                  const onSaveFilter = event.currentTarget.value;
                  setDraft((prev) => ({ ...prev, onSaveFilter }));
                }}
              />
            </div>
          )}

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="block text-xs font-semibold text-muted-foreground">Actions</label>
              <Button type="button" variant="ghost" className="h-6 px-2 text-xs" onClick={addAction}>
                + Add action
              </Button>
            </div>
            <p className="mb-2 text-[11px] text-muted-foreground">{PLACEHOLDER_HINT}</p>
            <div className="grid gap-2">
              {draft.actions.length === 0 && <p className="text-xs text-muted-foreground">No actions yet.</p>}
              {draft.actions.map((action, index) => (
                <ActionRow
                  key={index}
                  action={action}
                  onChange={(next) => updateAction(index, next)}
                  onRemove={() => removeAction(index)}
                  onMove={(direction) => moveAction(index, direction)}
                  canMoveUp={index > 0}
                  canMoveDown={index < draft.actions.length - 1}
                />
              ))}
            </div>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={save}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface HistoryPanelProps {
  title: string;
}

function HistoryPanel({ title }: HistoryPanelProps): ReactElement {
  const [records, setRecords] = useState<WorkflowRunRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    try {
      requireBridge()
        .workflow_history(title, 20)
        .then((result) => {
          if (!cancelled) setRecords(result);
        })
        .catch((err) => {
          if (!cancelled) setError(errorMessage("Failed to load run history", err));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } catch (err) {
      setError(errorMessage("Failed to load run history", err));
      setLoading(false);
    }
    return () => {
      cancelled = true;
    };
  }, [title]);

  return (
    <Card className="mt-2">
      <CardHeader className="text-sm font-semibold">Run history · {title}</CardHeader>
      <CardContent>
        {loading && <p className="text-xs text-muted-foreground">Loading…</p>}
        {error && <p className="text-xs text-destructive">{error}</p>}
        {!loading && !error && records.length === 0 && (
          <p className="text-xs text-muted-foreground">No runs recorded yet.</p>
        )}
        <div className="grid gap-1.5">
          {records.map((record) => (
            <div
              key={record.id}
              className="flex items-start justify-between gap-2 border-b border-border py-1 text-xs last:border-0"
            >
              <div>
                <div className="font-medium">{record.startedAt}</div>
                <div className="text-muted-foreground">{record.message}</div>
              </div>
              <Badge
                className={
                  record.status === "success" ? "bg-success/15 text-success" : "bg-destructive/15 text-destructive"
                }
              >
                {record.status}
              </Badge>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

export interface WorkflowsPageProps {
  wiki: WorkflowWiki;
  Tiddler: new (...args: unknown[]) => unknown;
}

export function WorkflowsPage({ wiki, Tiddler }: WorkflowsPageProps): ReactElement {
  const version = useWorkflowsVersion();
  const rows = useMemo(() => listWorkflows(wiki), [wiki, version]);
  const [editing, setEditing] = useState<WorkflowRow | null | "new">(null);
  const [selectedTitle, setSelectedTitle] = useState<string | null>(null);
  const [runningTitle, setRunningTitle] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);

  useEffect(() => {
    try {
      const unsubscribe = requireBridge().workflow_subscribe(() => notifyWorkflowsChanged());
      return unsubscribe;
    } catch {
      return undefined;
    }
  }, []);

  useEffect(() => {
    if (takeNewRequest(wiki, NEW_WORKFLOW_TITLE)) setEditing("new");
  }, [wiki, version]);

  const runNow = async (title: string) => {
    setRunError(null);
    setRunningTitle(title);
    try {
      await requireBridge().workflow_run_now(title);
      notifyWorkflowsChanged();
    } catch (error) {
      setRunError(errorMessage(`Failed to run "${title}"`, error));
    } finally {
      setRunningTitle(null);
    }
  };

  const toggleEnabled = (row: WorkflowRow) => {
    const enabled = row.definition.enabled ? "no" : "yes";
    wiki.addTiddler(new Tiddler(wiki.getTiddler(row.title), { [FIELD_ENABLED]: enabled }));
  };

  const remove = (title: string) => {
    if (confirmingDelete !== title) {
      setConfirmingDelete(title);
      return;
    }
    wiki.deleteTiddler(title);
    setConfirmingDelete(null);
    if (selectedTitle === title) setSelectedTitle(null);
  };

  return (
    <section className="mx-auto w-full max-w-[900px] bg-transparent p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <div className="text-lg font-semibold text-foreground">Workflows</div>
          <div className="text-sm text-muted-foreground">
            Automations run on schedule in the background, even while you're elsewhere in the wiki.
          </div>
        </div>
        <Button type="button" onClick={() => setEditing("new")}>
          + New workflow
        </Button>
      </div>

      {runError && (
        <div className="mb-3 rounded border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
          {runError}
        </div>
      )}

      {rows.length === 0 && (
        <Card>
          <CardContent className="py-6 text-center text-sm text-muted-foreground">
            No workflows yet. Create one to automate a recurring or event-driven task.
          </CardContent>
        </Card>
      )}

      <div className="grid gap-2">
        {rows.map((row) => (
          <Card key={row.title}>
            <CardContent className="flex flex-col gap-2 py-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <button
                    type="button"
                    className="text-left text-sm font-semibold text-foreground hover:underline"
                    onClick={() => setSelectedTitle(selectedTitle === row.title ? null : row.title)}
                  >
                    {row.title}
                  </button>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <Badge
                      className={
                        row.definition.enabled ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"
                      }
                    >
                      {row.definition.enabled ? "enabled" : "disabled"}
                    </Badge>
                    <span>{triggerSummary(row.definition)}</span>
                    {!row.definition.unreadable && <span>· {row.definition.actions.length} action(s)</span>}
                    <StatusBadge definition={row.definition} />
                  </div>
                  {row.definition.unreadable && (
                    <div className="mt-1 text-xs text-destructive">
                      The steps cannot be read, so Edit is off. Fix the JSON in the note.
                    </div>
                  )}
                  {row.definition.lastMessage && (
                    <div className="mt-1 text-[11px] text-muted-foreground">{row.definition.lastMessage}</div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button type="button" variant="ghost" className="h-7 px-2 text-xs" onClick={() => toggleEnabled(row)}>
                    {row.definition.enabled ? "Disable" : "Enable"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    disabled={runningTitle === row.title}
                    onClick={() => void runNow(row.title)}
                  >
                    {runningTitle === row.title ? "Running…" : "Run now"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    disabled={row.definition.unreadable}
                    onClick={() => setEditing(row)}
                  >
                    Edit
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className={
                      confirmingDelete === row.title ? "h-7 px-2 text-xs text-destructive" : "h-7 px-2 text-xs"
                    }
                    onClick={() => remove(row.title)}
                  >
                    {confirmingDelete === row.title ? "Confirm?" : "Delete"}
                  </Button>
                </div>
              </div>
              {selectedTitle === row.title && <HistoryPanel title={row.title} />}
            </CardContent>
          </Card>
        ))}
      </div>

      {editing && (
        <WorkflowEditorDialog
          wiki={wiki}
          Tiddler={Tiddler}
          editing={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}
