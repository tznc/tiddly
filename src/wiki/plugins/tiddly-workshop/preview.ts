import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type CompileResult, compileJsx } from "./compile";
import type { Draft } from "./drafts";
import { guardLoops } from "./loop-guard";
import { buildWorkshopPack, CODE_LINE, widgetName } from "./pack";
import {
  FRAME_QUERY,
  type FrameMessage,
  LOG_LEVELS,
  LOG_TEXT_LIMIT,
  type LogLevel,
  NETWORK_QUERY,
  type RenderMessage,
} from "./protocol";

export interface LogEntry {
  id: number;
  level: LogLevel;
  text: string;
  /** Times in a row this same entry came in. */
  count: number;
}

/** Quiet time after the last keystroke before the preview updates. */
export const PREVIEW_DELAY_MS = 300;
const LOG_LIMIT = 200;
const START_LIMIT_MS = 30_000;
/** Longest a frame may take to answer. It cannot when the plugin hangs it or leads it to another page. */
export const ANSWER_LIMIT_MS = 5000;

/** How long a shown plugin counts as one that can still hang the app, for instance from a timer. */
export const SETTLE_MS = 10_000;

/**
 * Remembers which plugin is being run. A plugin can hang the whole app, and opening it again
 * would hang it again, so a run that never finished leaves its mark.
 */
const RUNNING_KEY = "tiddly.workshop.running";
const markRunning = (slug: string | null) => {
  try {
    if (slug === null) localStorage.removeItem(RUNNING_KEY);
    else localStorage.setItem(RUNNING_KEY, slug);
  } catch {
    // Without storage there is only no warning next time.
  }
};
const didNotFinish = (slug: string) => {
  try {
    return localStorage.getItem(RUNNING_KEY) === slug;
  } catch {
    return false;
  }
};

export const addLog = (entries: LogEntry[], level: LogLevel, text: string): LogEntry[] => {
  const last = entries.at(-1);
  if (last && last.level === level && last.text === text) {
    return [...entries.slice(0, -1), { ...last, count: last.count + 1 }];
  }
  return [...entries, { id: (last?.id ?? 0) + 1, level, text, count: 1 }].slice(-LOG_LIMIT);
};

/** The message that shows a draft, or why it cannot be shown. */
export const previewMessage = (
  draft: Draft,
  options: Pick<RenderMessage, "run" | "reset" | "dark">,
): { compiled: CompileResult; message: RenderMessage | null } => {
  const guarded = compileJsx(draft.source, guardLoops(draft.source));
  // The added checks can break code that is fine without them.
  const compiled = guarded.ok ? guarded : compileJsx(draft.source);
  if (!compiled.ok) return { compiled, message: null };
  // Now, as TiddlyWiki writes a date, so that filters on recent or new notes find the samples.
  const now = new Date().toISOString().replace(/\D/g, "");
  return {
    compiled,
    message: {
      type: "tiddly:workshop-render",
      pack: buildWorkshopPack(draft, undefined, compiled),
      firstLine: CODE_LINE,
      widget: widgetName(draft.slug),
      attributes: draft.attributes ?? "",
      notes: draft.notes.filter(({ title }) => title.trim()).map((note) => ({ created: now, modified: now, ...note })),
      ...options,
    },
  };
};

const frameUrl = (hasNetwork: boolean) => {
  const url = new URL(window.location.href);
  url.search = hasNetwork ? `?${FRAME_QUERY}&${NETWORK_QUERY}` : `?${FRAME_QUERY}`;
  url.hash = "";
  return url.href;
};

const isDark = () => document.documentElement.classList.contains("dark");

/** Runs a draft in the sandboxed frame and keeps it up to date with every edit. */
export const useLivePreview = (draft: Draft) => {
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<"paused" | "starting" | "ready" | "stuck">(() =>
    didNotFinish(draft.slug) ? "paused" : "starting",
  );
  const [result, setResult] = useState<CompileResult | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  /** Changes to load the frame again from nothing. */
  const [session, setSession] = useState(0);
  /** Why the version on screen must not run in the wiki. */
  const [failure, setFailure] = useState<"load" | "loop" | "crash" | null>(null);
  /** The draft the preview last ran to the end. */
  const [shown, setShown] = useState<Draft | null>(null);
  const running = useRef(draft);
  const run = useRef(0);
  const needsReset = useRef(true);
  const answer = useRef(0);
  /** Pages the frame loaded in this session. The first is the wiki; a plugin can lead it to others. */
  const loads = useRef(0);
  const greeted = useRef(false);
  const latest = useRef(draft);
  latest.current = draft;

  const show = useCallback(() => {
    const reset = needsReset.current;
    const { compiled, message } = previewMessage(latest.current, { run: run.current + 1, reset, dark: isDark() });
    setResult(compiled);
    if (!message) return;
    run.current = message.run;
    running.current = latest.current;
    needsReset.current = false;
    setLogs([]);
    setFailure(null);
    markRunning(latest.current.slug);
    frame.current?.contentWindow?.postMessage(message, "*");
    window.clearTimeout(answer.current);
    answer.current = window.setTimeout(() => {
      answer.current = 0;
      setState("stuck");
    }, ANSWER_LIMIT_MS);
  }, []);

  const reset = useCallback(() => {
    needsReset.current = true;
    show();
  }, [show]);

  const restart = useCallback(() => {
    window.clearTimeout(answer.current);
    needsReset.current = true;
    loads.current = 0;
    greeted.current = false;
    setLogs([]);
    setState("starting");
    setSession((n) => n + 1);
  }, []);

  /** Never saved: an imported draft must not bring the permission along. */
  const [hasNetwork, setHasNetwork] = useState(false);
  const allowNetwork = (allow: boolean) => {
    if (allow === hasNetwork) return;
    setHasNetwork(allow);
    // The frame can only drop its policy by loading again. A paused plugin waits until the user runs it.
    if (state !== "paused") restart();
  };

  useEffect(() => {
    // The wiki keeps a sandbox's messages away from its other listeners (see preview-preload).
    const onMessage = (event: Event) => {
      const { source, data } = (event as CustomEvent<{ source: unknown; data: FrameMessage }>).detail;
      if (!frame.current || source !== frame.current.contentWindow) return;
      if (data?.type === "tiddly:workshop-ready") {
        // Once a session: a plugin that reloads its page would otherwise do so for ever.
        if (greeted.current) return;
        greeted.current = true;
        needsReset.current = true;
        setState("ready");
      } else if (data?.type === "tiddly:workshop-rendered") {
        if (data.run !== run.current) return;
        window.clearTimeout(answer.current);
        answer.current = window.setTimeout(() => markRunning(null), SETTLE_MS);
        setShown(running.current);
      } else if (data?.type === "tiddly:workshop-failed") {
        if (data.run !== run.current) return;
        const { reason } = data;
        // A stopped loop throws too, so a crash does not replace what is already known.
        if (reason === "crash") setFailure((known) => known ?? "crash");
        else setFailure(reason === "loop" ? "loop" : "load");
      } else if (data?.type === "tiddly:workshop-log" && data.run === run.current) {
        // A plugin can send this too, with anything in it.
        const { level, text } = data;
        if (typeof text !== "string" || !LOG_LEVELS.includes(level)) return;
        setLogs((entries) => addLog(entries, level, text.slice(0, LOG_TEXT_LIMIT)));
      }
    };
    // Leaving is no hang. A run that already took too long keeps its mark, and so does a paused one.
    const onLeave = () => {
      if (answer.current) markRunning(null);
      window.clearTimeout(answer.current);
    };
    window.addEventListener("tiddly:sandbox-message", onMessage);
    window.addEventListener("pagehide", onLeave);
    return () => {
      window.removeEventListener("tiddly:sandbox-message", onMessage);
      window.removeEventListener("pagehide", onLeave);
      onLeave();
    };
  }, []);

  const onLoad = useCallback(() => {
    loads.current += 1;
    if (loads.current > 1) setState("stuck");
  }, []);

  useEffect(() => {
    if (state !== "starting") return;
    const timer = window.setTimeout(() => setState("stuck"), START_LIMIT_MS);
    return () => window.clearTimeout(timer);
  }, [state, session]);

  const { source, assets, name, notes, attributes } = draft;
  const shownNotes = useRef(notes);
  useEffect(() => {
    if (shownNotes.current !== notes) needsReset.current = true;
    shownNotes.current = notes;
    // Without a preview the code is still checked, so its mistakes show while it starts or is paused.
    const check = () => setResult(compileJsx(latest.current.source));
    const timer = window.setTimeout(state === "ready" ? show : check, PREVIEW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [state, show, source, assets, name, notes, attributes]);

  useEffect(() => {
    const observer = new MutationObserver(() => state === "ready" && show());
    observer.observe(document.documentElement, { attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [state, show]);

  const problem = result && !result.ok ? result : null;
  return {
    failure,
    /** Whether the draft as it is now has run here. */
    isShown: shown?.source === source && shown.assets === assets,
    frame,
    onLoad,
    frameUrl: useMemo(() => frameUrl(hasNetwork), [hasNetwork]),
    hasNetwork,
    allowNetwork,
    session,
    state,
    problem,
    logs,
    clearLogs: () => setLogs([]),
    reset,
    restart,
  };
};
