import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactElement,
} from "react";

import { DateField } from "../components/date-field";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { Input } from "../components/ui/input";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { confirmInWiki } from "../lib/confirm";
import { showNotice } from "../lib/notice";
import { cn } from "../lib/utils";
import {
  activeSnooze,
  computeDueDate,
  editReminder,
  formatDoneSummary,
  formatScheduleSummary,
  generateReminderId,
  groupReminders,
  isRecurring,
  markReminderDone,
  nextWeeklyOccurrence,
  parseStore,
  QUICK_PRESETS,
  quickPresets,
  REMINDERS_STORE_TITLE,
  removeReminder,
  restoreReminder,
  serializeStore,
  snoozeReminder,
  upsertReminder,
  type ReminderBucket,
  type ReminderSchedule,
  type ReminderScheduleOnce,
  type ReminderV1,
} from "./reminders-core";
import { deadlineLabel } from "../tiddly-org/agenda-core";
import { type AgendaWiki, loadDeadlineWarnings } from "../tiddly-org/agenda-wiki";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: AgendaWiki & {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    addTiddler(tiddler: unknown): void;
    tiddlerExists(title: string): boolean;
    isShadowTiddler(title: string): boolean;
  };
  rootWidget: { dispatchEvent: (e: Record<string, unknown>) => void };
};

export function readStore() {
  return parseStore($tw.wiki.getTiddlerText(REMINDERS_STORE_TITLE, ""));
}

export function writeStore(store: ReturnType<typeof readStore>): void {
  const prev = $tw.wiki.getTiddler(REMINDERS_STORE_TITLE);
  const text = serializeStore(store);
  $tw.wiki.addTiddler(new $tw.Tiddler(prev, { title: REMINDERS_STORE_TITLE, type: "application/json", text }));
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
}

/** Creates a reminder in the store (used both by the page and the "Remind me" toolbar button). */
export function createReminder(text: string, schedule: ReminderSchedule, linkedTiddler?: string): string {
  const store = readStore();
  const reminder: ReminderV1 = {
    id: generateReminderId(),
    text,
    linkedTiddler,
    schedule,
    createdAt: new Date().toISOString(),
    done: false,
  };
  writeStore(upsertReminder(store, reminder));
  return reminder.id;
}

/** Non-empty, trimmed lines from quick-add input text. */
function splitLines(value: string): string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/** `tomorrow, 9:00 AM`, for the notice after a tick. */
function formatNextDue(due: Date, now: Date): string {
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const day =
    due.toDateString() === now.toDateString()
      ? "today"
      : due.toDateString() === tomorrow.toDateString()
        ? "tomorrow"
        : due.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return `${day}, ${due.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

const BUCKET_LABELS: Record<ReminderBucket, string> = {
  overdue: "Overdue",
  today: "Today",
  upcoming: "Upcoming",
  completed: "Completed",
};

type ScheduleMode = "once" | "interval" | "weekly";

type EditorState = {
  text: string;
  mode: ScheduleMode;
  /** `datetime-local` value shared by all modes; "Days of week" uses only its time. */
  at: string;
  everyDays: number;
  weeklyDays: Set<number>;
};

function toDatetimeLocalValue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDatetimeLocalValue(value: string): string {
  return new Date(value).toISOString();
}

/** A key the input method uses, such as the Enter that picks a candidate. WebKit reports it as keyCode 229 only. */
function isImeKey(e: KeyboardEvent): boolean {
  return e.nativeEvent.isComposing || e.keyCode === 229;
}

function withTime(at: string, time: string): string {
  const date = at.slice(0, 10) || toDatetimeLocalValue(new Date().toISOString()).slice(0, 10);
  return `${date}T${time}`;
}

const timeOf = (at: string) => at.slice(11, 16);
const isInvalid = (at: string) => Number.isNaN(new Date(at).getTime());

/** A date and a time, held as one `datetime-local` value. */
function DateTimeField({ label, at, onChange }: { label: string; at: string; onChange: (at: string) => void }) {
  return (
    <div className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <div className="flex flex-wrap gap-2">
        <DateField
          className="min-w-44 flex-1"
          label={label}
          onChange={(day) => onChange(`${day}T${timeOf(at)}`)}
          value={at.slice(0, 10)}
        />
        <Input
          aria-invalid={isInvalid(at)}
          aria-label="Time"
          className="w-40 grow"
          onChange={(e) => onChange(withTime(at, e.target.value))}
          type="time"
          value={timeOf(at)}
        />
      </div>
      {isInvalid(at) && <span className="text-destructive">Pick a date and time</span>}
    </div>
  );
}

export function defaultEditorState(text = "", schedule?: ReminderSchedule): EditorState {
  const inOneHour = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const base: EditorState = {
    text,
    mode: "once",
    at: toDatetimeLocalValue(inOneHour),
    everyDays: 1,
    weeklyDays: new Set([new Date().getDay()]),
  };
  if (!schedule) return base;
  if (schedule.type === "once") return { ...base, mode: "once", at: toDatetimeLocalValue(schedule.at) };
  if (schedule.type === "interval") {
    return {
      ...base,
      mode: "interval",
      at: toDatetimeLocalValue(schedule.anchorAt),
      everyDays: schedule.everyDays,
    };
  }
  return { ...base, mode: "weekly", at: withTime(base.at, schedule.time), weeklyDays: new Set(schedule.daysOfWeek) };
}

function editorStateToSchedule(state: EditorState): ReminderSchedule {
  if (state.mode === "once") return { type: "once", at: fromDatetimeLocalValue(state.at) };
  if (state.mode === "interval") {
    return {
      type: "interval",
      anchorAt: fromDatetimeLocalValue(state.at),
      everyDays: Math.max(1, state.everyDays),
    };
  }
  const days = [...state.weeklyDays].sort((a, b) => a - b);
  return { type: "weekly", time: timeOf(state.at) || "09:00", daysOfWeek: days };
}

/** "Days of week" keeps a date the user cannot see. When leaving it, a time already past moves to the next one. */
function changeMode(state: EditorState, mode: ScheduleMode): EditorState {
  const at = new Date(state.at);
  const now = new Date();
  if (state.mode !== "weekly" || !(at <= now)) return { ...state, mode };
  const days = state.weeklyDays.size ? [...state.weeklyDays] : [0, 1, 2, 3, 4, 5, 6];
  const next = nextWeeklyOccurrence(days, at.getHours(), at.getMinutes(), now);
  return { ...state, mode, at: toDatetimeLocalValue(next.toISOString()) };
}

const WEEKDAY_TOGGLES = [
  { day: 0, label: "S" },
  { day: 1, label: "M" },
  { day: 2, label: "T" },
  { day: 3, label: "W" },
  { day: 4, label: "T" },
  { day: 5, label: "F" },
  { day: 6, label: "S" },
] as const;

interface ScheduleEditorDialogProps {
  open: boolean;
  initial: EditorState;
  title: string;
  onCancel: () => void;
  onSave: (text: string, schedule: ReminderSchedule) => void;
}

/** Times pass while a page or form stays open. Timers stop while a computer sleeps, so focus checks too. */
function useClock(refresh: () => void): void {
  useEffect(() => {
    window.addEventListener("focus", refresh);
    const clock = setInterval(refresh, 30_000);
    return () => {
      window.removeEventListener("focus", refresh);
      clearInterval(clock);
    };
  }, []);
}

export function ScheduleEditorDialog({
  open,
  initial,
  title,
  onCancel,
  onSave,
}: ScheduleEditorDialogProps): ReactElement {
  const [state, setState] = useState<EditorState>(initial);
  const dateInvalid = state.mode !== "weekly" && isInvalid(state.at);
  const noWeekday = state.mode === "weekly" && state.weeklyDays.size === 0;
  const canSave = state.text.trim() !== "" && !dateInvalid && !noWeekday;
  const save = () => onSave(state.text.trim(), editorStateToSchedule(state));
  // The presets and their times must be from the same moment.
  const [now, setNow] = useState(() => new Date());
  useClock(() => setNow(new Date()));

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogContent data-tiddly-part="reminders:form">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Schedule a one-off reminder, or make it repeat.</DialogDescription>
        </DialogHeader>
        <div
          className="flex flex-col gap-3"
          onKeyDown={(e) => {
            // Buttons keep Enter for their own click.
            if (e.key !== "Enter" || isImeKey(e) || (e.target as Element).tagName !== "INPUT") return;
            e.preventDefault();
            if (canSave) save();
          }}
        >
          <Input
            autoFocus
            placeholder="Remind me to…"
            value={state.text}
            onChange={(e) => setState((s) => ({ ...s, text: e.target.value }))}
          />

          <Tabs className="gap-1 border-b border-border">
            <TabsTrigger active={state.mode === "once"} onClick={() => setState((s) => changeMode(s, "once"))}>
              Once
            </TabsTrigger>
            <TabsTrigger active={state.mode === "interval"} onClick={() => setState((s) => changeMode(s, "interval"))}>
              Recurring
            </TabsTrigger>
            <TabsTrigger active={state.mode === "weekly"} onClick={() => setState((s) => ({ ...s, mode: "weekly" }))}>
              Days of week
            </TabsTrigger>
          </Tabs>

          <div className="flex flex-wrap gap-1.5">
            {quickPresets(now).map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="cursor-pointer rounded-full border border-input bg-background px-2.5 py-1 text-xs text-foreground/80 hover:bg-accent"
                onClick={() => setState((s) => ({ ...s, ...defaultEditorState(s.text, preset.build(now)) }))}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {state.mode === "once" && (
            <DateTimeField at={state.at} label="Date" onChange={(at) => setState((s) => ({ ...s, at }))} />
          )}

          {state.mode === "interval" && (
            <div className="flex flex-col gap-3">
              <DateTimeField at={state.at} label="Starting" onChange={(at) => setState((s) => ({ ...s, at }))} />
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                Every
                <Input
                  type="number"
                  min={1}
                  className="w-16"
                  value={state.everyDays}
                  onChange={(e) => setState((s) => ({ ...s, everyDays: Math.max(1, Number(e.target.value) || 1) }))}
                />
                day(s)
              </label>
            </div>
          )}

          {state.mode === "weekly" && (
            <div className="flex flex-col gap-3">
              <div className="flex gap-1.5">
                {WEEKDAY_TOGGLES.map(({ day, label }) => {
                  const active = state.weeklyDays.has(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={active}
                      aria-label={`Toggle day ${day}`}
                      className={cn(
                        "grid size-8 cursor-pointer place-items-center rounded-full border border-input text-xs font-medium",
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "bg-background text-foreground/70 hover:bg-accent",
                      )}
                      onClick={() =>
                        setState((s) => {
                          const next = new Set(s.weeklyDays);
                          if (next.has(day)) next.delete(day);
                          else next.add(day);
                          return { ...s, weeklyDays: next };
                        })
                      }
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              {noWeekday && <p className="text-xs text-destructive">Pick at least one day.</p>}
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Time
                <Input
                  type="time"
                  value={timeOf(state.at)}
                  onChange={(e) => setState((s) => ({ ...s, at: withTime(s.at, e.target.value) }))}
                />
              </label>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" type="button" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" disabled={!canSave} onClick={save}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface MultiCreateConfirmDialogProps {
  lines: string[];
  onCancel: () => void;
  onConfirm: () => void;
}

function MultiCreateConfirmDialog({ lines, onCancel, onConfirm }: MultiCreateConfirmDialogProps): ReactElement {
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create {lines.length} reminders?</DialogTitle>
          <DialogDescription>Each line will become its own reminder.</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-1 text-sm text-foreground">
          {lines.map((line, index) => (
            <li key={index} className="truncate rounded-md border border-border/70 px-2.5 py-1.5">
              {line}
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="ghost" type="button" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" onClick={onConfirm}>
            Create {lines.length} reminders
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface ReminderRowProps {
  reminder: ReminderV1;
  bucket: ReminderBucket;
  now: Date;
  navigate: (title: string) => void;
  onEdit: (reminder: ReminderV1) => void;
  onSnooze: (reminder: ReminderV1, until: string) => void;
  onToggleDone: (reminder: ReminderV1) => void;
  onDelete: (reminder: ReminderV1) => void;
}

const presetTime = (id: string) => (now: Date) =>
  (QUICK_PRESETS.find((preset) => preset.id === id)!.build(now) as ReminderScheduleOnce).at;

const SNOOZE_OPTIONS = [
  { label: "In 1 hour", until: (now: Date) => new Date(now.getTime() + 3_600_000).toISOString() },
  // Today only: the preset moves on to tomorrow from 18:00, and then this time is past and not offered.
  { label: "This evening", until: (now: Date) => new Date(new Date(now).setHours(18, 0, 0, 0)).toISOString() },
  { label: "Tomorrow morning", until: presetTime("tomorrow") },
  { label: "Next week", until: presetTime("next-week") },
];

/** Mounted when the menu opens, so the times it offers are current. */
function SnoozeItems({ reminder, onSnooze }: Pick<ReminderRowProps, "reminder" | "onSnooze">): ReactElement[] {
  const now = new Date();
  const after = Math.max(now.getTime(), computeDueDate(reminder, now).getTime());
  // Never empty on an overdue or today row: tomorrow morning is later than both.
  return SNOOZE_OPTIONS.filter((option) => Date.parse(option.until(now)) > after).map((option) => (
    <DropdownMenuItem key={option.label} onSelect={() => onSnooze(reminder, option.until(new Date()))}>
      {option.label}
    </DropdownMenuItem>
  ));
}

function ReminderRow({
  reminder,
  bucket,
  now,
  navigate,
  onEdit,
  onSnooze,
  onToggleDone,
  onDelete,
}: ReminderRowProps): ReactElement {
  const isCompleted = bucket === "completed";
  const snooze = activeSnooze(reminder);
  // The schedule of a repeating reminder does not change when it is ticked, so the row needs its date.
  const due = isRecurring(reminder.schedule) ? computeDueDate(reminder, now) : null;
  const missed = !isCompleted && computeDueDate(reminder, now) < now;
  const linked = reminder.linkedTiddler;
  const linkFound = !!linked && ($tw.wiki.tiddlerExists(linked) || $tw.wiki.isShadowTiddler(linked));
  return (
    <div className="flex items-start gap-2.5 border-b border-border/70 px-3 py-2.5 last:border-b-0">
      <input
        type="checkbox"
        data-reminder-id={reminder.id}
        className="mt-0.5 size-4 shrink-0 cursor-pointer accent-primary"
        checked={isCompleted}
        aria-label={isCompleted ? "Restore reminder" : "Mark reminder done"}
        onChange={() => onToggleDone(reminder)}
      />
      <div className="min-w-0 flex-1">
        <div
          className={cn("truncate text-[13px] text-foreground", isCompleted && "text-muted-foreground line-through")}
        >
          {reminder.text}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
          <Badge className={cn(missed && "bg-destructive/15 text-destructive")}>
            {(isCompleted && formatDoneSummary(reminder.doneAt, now)) || formatScheduleSummary(reminder.schedule)}
          </Badge>
          {snooze && <Badge>Snoozed to {formatScheduleSummary({ type: "once", at: snooze })}</Badge>}
          {due && !snooze && !Number.isNaN(due.getTime()) && (
            <span className="text-[11px] text-muted-foreground">
              Due {due.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}
            </span>
          )}
          {linked &&
            (linkFound ? (
              <button
                type="button"
                className="cursor-pointer text-[11px] text-muted-foreground underline-offset-2 hover:underline"
                onClick={() => navigate(linked)}
              >
                {linked}
              </button>
            ) : (
              <span className="text-[11px] text-muted-foreground">{linked} (not found)</span>
            ))}
        </div>
      </div>
      <div className="flex shrink-0 gap-1">
        {(bucket === "overdue" || bucket === "today") && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="h-7 px-2 text-xs" type="button">
                Snooze
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <SnoozeItems reminder={reminder} onSnooze={onSnooze} />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {!isCompleted && (
          <Button variant="ghost" className="h-7 px-2 text-xs" type="button" onClick={() => onEdit(reminder)}>
            Edit
          </Button>
        )}
        <Button variant="ghost" className="h-7 px-2 text-xs" type="button" onClick={() => onDelete(reminder)}>
          Delete
        </Button>
      </div>
    </div>
  );
}

interface QuickAddProps {
  presets: ReturnType<typeof quickPresets>;
  /** Set here, so that the page can empty the field once the text is saved. */
  clearRef: MutableRefObject<() => void>;
  onSubmit: (lines: string[], scheduleBuilder: (now: Date) => ReminderSchedule) => void;
  onMore: (text: string) => void;
}

/** Holds the typed text, so that a key draws the field again and not the whole list. */
function QuickAdd({ presets, clearRef, onSubmit, onMore }: QuickAddProps): ReactElement {
  const [quickText, setQuickText] = useState("");
  const hintId = useId();
  clearRef.current = () => setQuickText("");
  // Grows with the number of lines (Shift+Enter adds one) instead of measuring scrollHeight,
  // which stays reliable across environments that don't run a real layout engine.
  const quickAddRows = Math.min(8, Math.max(1, quickText.split("\n").length));
  const trySubmit = (scheduleBuilder: (now: Date) => ReminderSchedule) => {
    const lines = splitLines(quickText);
    if (lines.length > 0) onSubmit(lines, scheduleBuilder);
  };
  const defaultLabel = presets[0].label.toLowerCase();
  const submitDefault = () => trySubmit(presets[0].build);

  return (
    <>
      <div className="flex flex-col gap-1">
        <div className="flex gap-2">
          <textarea
            rows={quickAddRows}
            placeholder="Remind me to…"
            aria-describedby={hintId}
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
            onKeyDown={(e) => {
              if (isImeKey(e)) return;
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submitDefault();
              }
            }}
            className="flex w-full resize-none overflow-hidden rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-sm transition placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          />
          <Button type="button" disabled={!quickText.trim()} onClick={submitDefault}>
            Save for {defaultLabel}
          </Button>
        </div>
        <div id={hintId} className="hidden text-xs text-muted-foreground pointer-fine:block">
          Enter saves for {defaultLabel}
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            disabled={!quickText.trim()}
            className="cursor-pointer rounded-full border border-input bg-background px-2.5 py-1 text-xs text-foreground/80 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
            onClick={() => trySubmit(preset.build)}
          >
            {preset.label}
          </button>
        ))}
        {/* The dialog has a one-line title, so it cannot take several reminders. */}
        <Button
          type="button"
          variant="ghost"
          className="h-7 px-2 text-xs"
          disabled={splitLines(quickText).length > 1}
          onClick={() => onMore(quickText.trim())}
        >
          More options…
        </Button>
      </div>
    </>
  );
}

export interface RemindersPageProps {
  navigate: (title: string) => void;
}

/** Sent on `window` when the store changes outside this page, such as from the Calendar header. */
export const REMINDERS_CHANGED_EVENT = "tiddly-reminders:changed";

type PendingMulti = { lines: string[]; schedule: ReminderSchedule };

export function RemindersPage({ navigate }: RemindersPageProps): ReactElement {
  const [version, setVersion] = useState(0);
  const [editingReminder, setEditingReminder] = useState<ReminderV1 | null>(null);
  const [newDraft, setNewDraft] = useState<EditorState | null>(null);
  const [pendingMulti, setPendingMulti] = useState<PendingMulti | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);

  const pageRef = useRef<HTMLDivElement>(null);
  const clearQuickAdd = useRef(() => {});
  // The row whose checkbox takes the focus after the next render.
  const focusId = useRef<string | null>(null);
  const store = useMemo(() => readStore(), [version]);
  const now = useMemo(() => new Date(), [version]);
  const groups = useMemo(() => groupReminders(Object.values(store.items), now), [store, now]);
  // Task deadlines in their warning window, derived from tiddler fields (not stored as reminders).
  const deadlines = useMemo(() => loadDeadlineWarnings($tw.wiki, now), [now]);

  const refresh = () => setVersion((v) => v + 1);
  useEffect(() => {
    window.addEventListener(REMINDERS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(REMINDERS_CHANGED_EVENT, refresh);
  }, []);
  useClock(refresh);

  useEffect(() => {
    if (!focusId.current) return;
    const row = pageRef.current?.querySelector<HTMLElement>(`[data-reminder-id="${CSS.escape(focusId.current)}"]`);
    (row ?? pageRef.current)?.focus();
    focusId.current = null;
  }, [version]);

  /** Enter, or the Save button, or a preset chip: creates immediately for a single line, else confirms a bulk create. */
  const submitQuickAdd = (lines: string[], scheduleBuilder: (now: Date) => ReminderSchedule) => {
    // The time the preset had when it was shown, or its label could be wrong.
    const schedule = scheduleBuilder(now);
    if (lines.length === 1) {
      createReminder(lines[0], schedule);
      clearQuickAdd.current();
      refresh();
      return;
    }
    setPendingMulti({ lines, schedule });
  };

  const confirmMultiCreate = () => {
    if (!pendingMulti) return;
    for (const line of pendingMulti.lines) {
      createReminder(line, pendingMulti.schedule);
    }
    setPendingMulti(null);
    clearQuickAdd.current();
    refresh();
  };

  /** For a reminder that leaves its place: the next row takes the focus, or the one before it. */
  const focusNext = (reminder: ReminderV1) => {
    const rows = reminder.done ? groups.completed : [...groups.overdue, ...groups.today, ...groups.upcoming];
    const index = rows.findIndex((r) => r.id === reminder.id);
    focusId.current = (rows[index + 1] ?? rows[index - 1] ?? reminder).id;
  };

  const handleToggleDone = (reminder: ReminderV1) => {
    if (reminder.done) {
      writeStore(upsertReminder(readStore(), restoreReminder(reminder)));
      refresh();
      return;
    }
    const now = new Date();
    focusNext(reminder);
    const next = markReminderDone(reminder, now);
    writeStore(upsertReminder(readStore(), next));
    refresh();
    const undo = () => {
      // An edit, a deletion or another tick since this one wins over Undo.
      if (JSON.stringify(readStore().items[reminder.id]) !== JSON.stringify(next)) return;
      focusId.current = reminder.id;
      writeStore(upsertReminder(readStore(), reminder));
      refresh();
    };
    const due = isRecurring(reminder.schedule) ? `. Next: ${formatNextDue(computeDueDate(next, now), now)}` : "";
    showNotice({ text: `Done: ${reminder.text}${due}`, action: { label: "Undo", run: undo } });
  };

  const handleSnooze = (reminder: ReminderV1, until: string) => {
    // If the row stays, the menu gives the focus back to its Snooze button.
    focusNext(reminder);
    writeStore(upsertReminder(readStore(), snoozeReminder(reminder, until)));
    refresh();
  };

  const handleDelete = (reminder: ReminderV1) => {
    focusNext(reminder);
    writeStore(removeReminder(readStore(), reminder.id));
    refresh();
  };

  const handleDeleteCompleted = async () => {
    const ids = groups.completed.map((reminder) => reminder.id);
    const confirmed = await confirmInWiki({
      title: `Delete ${ids.length} completed ${ids.length === 1 ? "reminder" : "reminders"}?`,
      text: "You cannot get them back.",
      action: "Delete reminders",
    });
    if (!confirmed) return;
    // Read again: a reminder can be restored while the dialog is open.
    const current = readStore();
    writeStore(ids.reduce((next, id) => (next.items[id]?.done ? removeReminder(next, id) : next), current));
    refresh();
  };

  const handleSaveEdit = (text: string, schedule: ReminderSchedule) => {
    if (!editingReminder) return;
    writeStore(upsertReminder(readStore(), editReminder(editingReminder, text, schedule, new Date())));
    setEditingReminder(null);
    refresh();
  };

  const handleSaveNew = (text: string, schedule: ReminderSchedule) => {
    createReminder(text, schedule);
    setNewDraft(null);
    clearQuickAdd.current();
    refresh();
  };

  const presets = quickPresets(now);
  const activeCount = groups.overdue.length + groups.today.length;
  const dueCount = activeCount + deadlines.filter((entry) => entry.daysDelta <= 0).length;
  const orderedBuckets: ReminderBucket[] = ["overdue", "today", "upcoming"];

  return (
    <div ref={pageRef} tabIndex={-1} className="mx-auto flex max-w-2xl flex-col gap-4 outline-none">
      {dueCount > 0 && <div className="text-sm text-muted-foreground">{dueCount} due</div>}

      <QuickAdd
        presets={presets}
        clearRef={clearQuickAdd}
        onSubmit={submitQuickAdd}
        onMore={(text) => setNewDraft(defaultEditorState(text))}
      />

      {deadlines.length > 0 && (
        <div className="flex flex-col gap-1.5" data-tiddly-part="reminders:deadlines">
          <div className="text-[10.5px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">Deadlines</div>
          <Card className="overflow-hidden py-0">
            {deadlines.map((entry) => (
              <div
                key={entry.title}
                className="flex items-center gap-2.5 border-b border-border/70 px-3 py-2.5 last:border-b-0"
              >
                {entry.todo && (
                  <span className="rounded border border-current px-1.5 text-[11px] font-semibold">{entry.todo}</span>
                )}
                <button
                  type="button"
                  className="min-w-0 flex-1 cursor-pointer truncate text-left text-[13px] text-foreground hover:underline"
                  onClick={() => navigate(entry.title)}
                >
                  {entry.title}
                </button>
                <Badge className={cn(entry.daysDelta <= 0 && "bg-destructive/15 text-destructive")}>
                  {deadlineLabel(entry)}
                </Badge>
              </div>
            ))}
          </Card>
        </div>
      )}

      {orderedBuckets.map((bucket) => {
        const items = groups[bucket];
        if (!items.length) return null;
        return (
          <div key={bucket} className="flex flex-col gap-1.5">
            <div className="text-[10.5px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
              {BUCKET_LABELS[bucket]}
            </div>
            <Card className="overflow-hidden py-0">
              {items.map((reminder) => (
                <ReminderRow
                  key={reminder.id}
                  reminder={reminder}
                  bucket={bucket}
                  now={now}
                  navigate={navigate}
                  onEdit={(r) => setEditingReminder(r)}
                  onSnooze={handleSnooze}
                  onToggleDone={handleToggleDone}
                  onDelete={handleDelete}
                />
              ))}
            </Card>
          </div>
        );
      })}

      {activeCount === 0 && groups.upcoming.length === 0 && deadlines.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No reminders. Add one above. Tiddly does not send notifications yet.
        </p>
      )}

      {groups.completed.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            className="w-fit cursor-pointer text-[10.5px] font-semibold tracking-[0.06em] text-muted-foreground uppercase hover:text-foreground"
            onClick={() => setShowCompleted((s) => !s)}
          >
            {showCompleted ? "Hide" : "Show"} completed ({groups.completed.length})
          </button>
          {showCompleted && (
            <Card className="overflow-hidden py-0">
              {groups.completed.map((reminder) => (
                <ReminderRow
                  key={reminder.id}
                  reminder={reminder}
                  bucket="completed"
                  now={now}
                  navigate={navigate}
                  onEdit={(r) => setEditingReminder(r)}
                  onSnooze={handleSnooze}
                  onToggleDone={handleToggleDone}
                  onDelete={handleDelete}
                />
              ))}
            </Card>
          )}
          {showCompleted && (
            <Button
              type="button"
              className="w-fit text-destructive hover:text-destructive"
              onClick={handleDeleteCompleted}
            >
              Delete all completed
            </Button>
          )}
        </div>
      )}

      {editingReminder && (
        <ScheduleEditorDialog
          open
          title="Edit reminder"
          initial={defaultEditorState(editingReminder.text, editingReminder.schedule)}
          onCancel={() => setEditingReminder(null)}
          onSave={handleSaveEdit}
        />
      )}

      {newDraft && (
        <ScheduleEditorDialog
          open
          title="New reminder"
          initial={newDraft}
          onCancel={() => setNewDraft(null)}
          onSave={handleSaveNew}
        />
      )}

      {pendingMulti && (
        <MultiCreateConfirmDialog
          lines={pendingMulti.lines}
          onCancel={() => setPendingMulti(null)}
          onConfirm={confirmMultiCreate}
        />
      )}
    </div>
  );
}
