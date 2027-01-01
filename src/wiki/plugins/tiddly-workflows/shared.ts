/**
 * Constants and JSON shapes shared between the Workflows UI and the wiki data model.
 * Field names / action shapes here MUST match `src-tauri/src/workflows.rs` byte-for-byte —
 * the Rust scheduler reads these same tiddler fields and the same `{"actions":[...]}` JSON
 * body directly off disk; nothing here is re-validated on the Rust side beyond what that
 * module already does defensively (unknown/malformed actions surface as a failed run).
 */

export const WORKFLOWS_VIEW_TITLE = "$:/plugins/tiddly-app-workflows/ui/WorkflowsView";
export const WORKFLOW_TAG = "$:/tags/Workflow";

export const FIELD_ENABLED = "workflow-enabled";
export const FIELD_TRIGGER = "workflow-trigger";
export const FIELD_INTERVAL_MINUTES = "workflow-interval-minutes";
export const FIELD_DAILY_TIME = "workflow-daily-time";
export const FIELD_ONSAVE_FILTER = "workflow-onsave-filter";
export const FIELD_LAST_RUN = "workflow-last-run";
export const FIELD_LAST_STATUS = "workflow-last-status";
export const FIELD_LAST_MESSAGE = "workflow-last-message";

export const TRIGGER_TYPES = ["manual", "interval", "daily", "onSave"] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];

export const TRIGGER_LABELS: Record<TriggerType, string> = {
  manual: "Manual only",
  interval: "Every N minutes",
  daily: "Daily at a time",
  onSave: "When a tiddler is saved",
};

export const ACTION_TYPES = ["createTiddler", "appendText", "setField", "addTag", "deleteTiddler"] as const;
export type WorkflowActionType = (typeof ACTION_TYPES)[number];

export const ACTION_TYPE_LABELS: Record<WorkflowActionType, string> = {
  createTiddler: "Create tiddler",
  appendText: "Append text",
  setField: "Set field",
  addTag: "Add tag",
  deleteTiddler: "Delete tiddler",
};

export type WorkflowAction =
  | { type: "createTiddler"; title: string; text?: string; tags?: string }
  | { type: "appendText"; title: string; text: string; separator?: string }
  | { type: "setField"; title: string; field: string; value: string }
  | { type: "addTag"; title: string; tag: string }
  | { type: "deleteTiddler"; title: string };

export const PLACEHOLDER_HINT = "{{date}} = 2026-08-15 · {{time}} = 14:30 · {{datetime}} = 2026-08-15 14:30";

export function defaultActionFor(type: WorkflowActionType): WorkflowAction {
  switch (type) {
    case "createTiddler":
      return { type, title: "", text: "", tags: "" };
    case "appendText":
      return { type, title: "", text: "" };
    case "setField":
      return { type, title: "", field: "", value: "" };
    case "addTag":
      return { type, title: "", tag: "" };
    case "deleteTiddler":
      return { type, title: "" };
  }
}

export interface WorkflowDefinition {
  title: string;
  enabled: boolean;
  trigger: TriggerType;
  intervalMinutes: number;
  dailyTime: string;
  onSaveFilter: string;
  lastRun?: string;
  lastStatus?: "success" | "error";
  lastMessage?: string;
  actions: WorkflowAction[];
  /** The note's text is not a step list the form can show, so saving the form would erase it. */
  unreadable?: boolean;
}

export function emptyWorkflow(): WorkflowDefinition {
  return {
    title: "",
    enabled: false,
    trigger: "manual",
    intervalMinutes: 60,
    dailyTime: "09:00",
    onSaveFilter: "",
    actions: [],
  };
}

/** Returns null when some of the text would be lost by reading it into the form. */
function parseActions(text: string | undefined): WorkflowAction[] | null {
  if (!text || !text.trim()) return [];
  try {
    const parsed = JSON.parse(text) as { actions?: unknown } | null;
    if (parsed && typeof parsed === "object" && Object.keys(parsed).length === 0) return [];
    const actions = parsed?.actions;
    const known = (action: unknown) =>
      ACTION_TYPES.includes((action as { type?: string } | null)?.type as WorkflowActionType);
    return Array.isArray(actions) && actions.every(known) ? (actions as WorkflowAction[]) : null;
  } catch {
    return null;
  }
}

function normalizeTrigger(value: string | undefined): TriggerType {
  return (TRIGGER_TYPES as readonly string[]).includes(value ?? "") ? (value as TriggerType) : "manual";
}

export function parseWorkflowTiddler(fields: Record<string, string>): WorkflowDefinition {
  const actions = parseActions(fields.text);
  return {
    title: fields.title ?? "",
    enabled: fields[FIELD_ENABLED] === "yes",
    trigger: normalizeTrigger(fields[FIELD_TRIGGER]),
    intervalMinutes: Number(fields[FIELD_INTERVAL_MINUTES]) || 60,
    dailyTime: fields[FIELD_DAILY_TIME] || "09:00",
    onSaveFilter: fields[FIELD_ONSAVE_FILTER] ?? "",
    lastRun: fields[FIELD_LAST_RUN] || undefined,
    lastStatus:
      fields[FIELD_LAST_STATUS] === "error" ? "error" : fields[FIELD_LAST_STATUS] === "success" ? "success" : undefined,
    lastMessage: fields[FIELD_LAST_MESSAGE] || undefined,
    actions: actions ?? [],
    unreadable: actions === null,
  };
}

/** Builds the tiddler fields to persist for `definition`, preserving any other existing fields. */
export function workflowToFields(
  definition: WorkflowDefinition,
  existing: Record<string, string> = {},
): Record<string, string> {
  return {
    ...existing,
    title: definition.title,
    // A listed note already has the tag, and its own tag list must stay as written.
    tags: existing.tags ?? WORKFLOW_TAG,
    type: "application/json",
    [FIELD_ENABLED]: definition.enabled ? "yes" : "no",
    [FIELD_TRIGGER]: definition.trigger,
    [FIELD_INTERVAL_MINUTES]: String(Math.max(1, Math.round(definition.intervalMinutes || 60))),
    [FIELD_DAILY_TIME]: definition.dailyTime || "09:00",
    [FIELD_ONSAVE_FILTER]: definition.onSaveFilter || "",
    text: JSON.stringify({ actions: definition.actions }, null, 2),
  };
}

export function triggerSummary(
  definition: Pick<WorkflowDefinition, "trigger" | "intervalMinutes" | "dailyTime" | "onSaveFilter">,
): string {
  switch (definition.trigger) {
    case "interval":
      return `Every ${definition.intervalMinutes}m`;
    case "daily":
      return `Daily @ ${definition.dailyTime}`;
    case "onSave":
      return definition.onSaveFilter ? `On save: ${definition.onSaveFilter}` : "On save (no filter set)";
    case "manual":
    default:
      return "Manual only";
  }
}
