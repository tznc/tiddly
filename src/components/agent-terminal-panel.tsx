import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

import { cn } from "../lib/utils";
import { xtermThemeForMode, TERMINAL_FONT_FAMILY } from "../lib/terminal-theme";
import {
  terminalKill,
  terminalResize,
  terminalSpawn,
  terminalWrite,
  type AgentProvider,
} from "../lib/api";
import { Button } from "./button";

const PROVIDERS: { id: AgentProvider; label: string }[] = [
  { id: "claude", label: "Claude" },
  { id: "codex", label: "Codex" },
  { id: "cursor", label: "Cursor" },
];

interface AgentSession {
  tabId: string;
  sessionId: string | null;
  provider: AgentProvider;
  status: "starting" | "running" | "error" | "exited";
  error?: string;
}

interface TerminalOutputPayload {
  sessionId: string;
  data: string;
}

interface TerminalExitPayload {
  sessionId: string;
}

function isDarkMode(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.classList.contains("dark");
}

/** One xterm.js instance bound to a single PTY session's Tauri events. */
function AgentTerminalView({
  sessionId,
  isActive,
}: {
  sessionId: string;
  isActive: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    const term = new Terminal({
      fontFamily: TERMINAL_FONT_FAMILY,
      fontSize: 12,
      cursorBlink: true,
      theme: xtermThemeForMode(isDarkMode()),
      allowProposedApi: true,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(containerRef.current);
    fitAddon.fit();
    termRef.current = term;
    fitRef.current = fitAddon;

    const onData = term.onData((data) => {
      void terminalWrite(sessionId, data);
    });

    let resizeFrame = 0;
    const resizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => {
        fitAddon.fit();
        void terminalResize(sessionId, term.cols, term.rows);
      });
    });
    resizeObserver.observe(containerRef.current);

    const unlistenOutput = listen<TerminalOutputPayload>(
      "terminal-output",
      (event) => {
        if (event.payload.sessionId !== sessionId) return;
        term.write(event.payload.data);
      },
    );
    const unlistenExit = listen<TerminalExitPayload>(
      "terminal-exit",
      (event) => {
        if (event.payload.sessionId !== sessionId) return;
        term.write("\r\n\x1b[2m[session ended]\x1b[0m\r\n");
      },
    );
    const unlistenTheme = listen<boolean>("toggle-theme", () => {
      term.options.theme = xtermThemeForMode(isDarkMode());
    });

    return () => {
      onData.dispose();
      resizeObserver.disconnect();
      unlistenOutput.then((fn) => fn());
      unlistenExit.then((fn) => fn());
      unlistenTheme.then((fn) => fn());
      term.dispose();
    };
  }, [sessionId]);

  useEffect(() => {
    if (isActive) {
      fitRef.current?.fit();
      termRef.current?.focus();
    }
  }, [isActive]);

  return (
    <div
      className={cn("absolute inset-0 p-2", !isActive && "hidden")}
      ref={containerRef}
    />
  );
}

/** Docked panel that hosts one or more embedded AI agent terminals (cursor / claude / codex). */
export function AgentTerminalPanel({
  cwd,
  className,
}: {
  cwd: string | null;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const nextTabId = useRef(0);

  const startAgent = useCallback(
    async (provider: AgentProvider) => {
      if (!cwd) return;
      const tabId = `t${nextTabId.current++}`;
      const draft: AgentSession = { tabId, sessionId: null, provider, status: "starting" };
      setSessions((prev) => [...prev, draft]);
      setActiveTabId(tabId);
      setOpen(true);
      try {
        const info = await terminalSpawn(provider, cwd, 100, 30);
        setSessions((prev) =>
          prev.map((s) =>
            s.tabId === tabId
              ? { ...s, sessionId: info.sessionId, status: "running" }
              : s,
          ),
        );
      } catch (error) {
        setSessions((prev) =>
          prev.map((s) =>
            s.tabId === tabId
              ? { ...s, status: "error", error: String(error) }
              : s,
          ),
        );
      }
    },
    [cwd],
  );

  const closeTab = useCallback(
    (tabId: string) => {
      setSessions((prev) => {
        const target = prev.find((s) => s.tabId === tabId);
        if (target?.sessionId) {
          void terminalKill(target.sessionId);
        }
        const remaining = prev.filter((s) => s.tabId !== tabId);
        setActiveTabId((current) => {
          if (current !== tabId) return current;
          return remaining.length > 0 ? remaining[remaining.length - 1].tabId : null;
        });
        return remaining;
      });
    },
    [],
  );

  useEffect(() => {
    return () => {
      sessions.forEach((s) => {
        if (s.sessionId) void terminalKill(s.sessionId);
      });
      // Only run on unmount; intentionally not depending on `sessions`.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    };
  }, []);

  if (!open) {
    return (
      <div className={cn("absolute right-3 bottom-3 z-20", className)}>
        <Button
          disabled={!cwd}
          onClick={() => setOpen(true)}
          size="sm"
          title={cwd ? "Open AI agent terminals" : "Open a wiki to start an agent"}
          variant="secondary"
        >
          Agents
        </Button>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "absolute inset-x-2 bottom-2 z-20 flex h-[38vh] min-h-[220px] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xl",
        className,
      )}
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-border bg-secondary/60 px-2 py-1.5">
        <div className="flex flex-1 items-center gap-1 overflow-x-auto">
          {sessions.map((s) => (
            <button
              className={cn(
                "flex items-center gap-1.5 rounded-md px-2 py-1 text-xs whitespace-nowrap text-muted-foreground hover:bg-muted",
                activeTabId === s.tabId && "bg-muted text-foreground",
              )}
              key={s.tabId}
              onClick={() => setActiveTabId(s.tabId)}
              type="button"
            >
              <span className="capitalize">{s.provider}</span>
              {s.status === "starting" && <span className="opacity-60">…</span>}
              {s.status === "error" && <span className="text-destructive">!</span>}
              <span
                aria-label="Close terminal"
                className="ml-1 rounded px-1 hover:bg-background/60"
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(s.tabId);
                }}
                role="button"
              >
                ×
              </span>
            </button>
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {PROVIDERS.map((p) => (
            <Button
              disabled={!cwd}
              key={p.id}
              onClick={() => void startAgent(p.id)}
              size="xs"
              variant="outline"
            >
              + {p.label}
            </Button>
          ))}
          <Button onClick={() => setOpen(false)} size="icon-xs" variant="ghost">
            ×
          </Button>
        </div>
      </header>
      <div className="relative min-h-0 flex-1 bg-card">
        {sessions.length === 0 && (
          <div className="grid h-full place-items-center text-xs text-muted-foreground">
            Start an agent to open a terminal here.
          </div>
        )}
        {sessions.map((s) =>
          s.sessionId ? (
            <AgentTerminalView
              isActive={activeTabId === s.tabId}
              key={s.sessionId}
              sessionId={s.sessionId}
            />
          ) : s.status === "error" ? (
            <div
              className={cn(
                "absolute inset-0 grid place-items-center p-4 text-center text-xs text-destructive",
                activeTabId !== s.tabId && "hidden",
              )}
              key={s.tabId}
            >
              Failed to start {s.provider}: {s.error}
            </div>
          ) : null,
        )}
      </div>
    </div>
  );
}

export default AgentTerminalPanel;
