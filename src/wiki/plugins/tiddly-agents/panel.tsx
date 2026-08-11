import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { AgentTerminal } from "./agent-terminal";
import { requireTerminalBridge, type AgentProvider } from "./bridge";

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

/**
 * Sidebar tab content that hosts one or more embedded AI agent terminals
 * (cursor / claude / codex), scoped to the currently open wiki's root folder.
 * Lives inside the right-hand Inspector (see tiddly-shell.tsx's `Inspector`
 * component), alongside the Info and Backlinks tabs.
 */
export function AgentSidebarPanel() {
  const [cwd, setCwd] = useState<string | null>(null);
  const [cwdError, setCwdError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const nextTabId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const bridge = requireTerminalBridge();
        const status = await bridge.tw_get_status();
        if (!cancelled) setCwd(status.wikiRootPath);
      } catch (error) {
        if (!cancelled) setCwdError(String(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const startAgent = useCallback(
    async (provider: AgentProvider) => {
      if (!cwd) return;
      const tabId = `t${nextTabId.current++}`;
      const draft: AgentSession = { tabId, sessionId: null, provider, status: "starting" };
      setSessions((prev) => [...prev, draft]);
      setActiveTabId(tabId);
      try {
        const bridge = requireTerminalBridge();
        const info = await bridge.terminal_spawn(provider, cwd, 80, 24);
        setSessions((prev) =>
          prev.map((s) =>
            s.tabId === tabId ? { ...s, sessionId: info.sessionId, status: "running" } : s,
          ),
        );
      } catch (error) {
        setSessions((prev) =>
          prev.map((s) => (s.tabId === tabId ? { ...s, status: "error", error: String(error) } : s)),
        );
      }
    },
    [cwd],
  );

  const closeTab = useCallback((tabId: string) => {
    setSessions((prev) => {
      const target = prev.find((s) => s.tabId === tabId);
      if (target?.sessionId) {
        try {
          void requireTerminalBridge().terminal_kill(target.sessionId);
        } catch {
          // Bridge unavailable (e.g. iframe tearing down) -- nothing to clean up client-side.
        }
      }
      const remaining = prev.filter((s) => s.tabId !== tabId);
      setActiveTabId((current) =>
        current !== tabId ? current : remaining.length > 0 ? remaining[remaining.length - 1].tabId : null,
      );
      return remaining;
    });
  }, []);

  useEffect(() => {
    return () => {
      sessions.forEach((s) => {
        if (!s.sessionId) return;
        try {
          void requireTerminalBridge().terminal_kill(s.sessionId);
        } catch {
          // Bridge unavailable at teardown -- nothing to clean up client-side.
        }
      });
      // Only run on unmount; intentionally not depending on `sessions`.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    };
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-2 py-1.5">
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
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-2 py-1.5">
        {PROVIDERS.map((p) => (
          <Button
            className="px-2 py-1 text-xs"
            disabled={!cwd}
            key={p.id}
            onClick={() => void startAgent(p.id)}
          >
            + {p.label}
          </Button>
        ))}
      </div>
      <div className="relative min-h-0 flex-1">
        {cwdError && (
          <div className="grid h-full place-items-center p-4 text-center text-xs text-destructive">
            {cwdError}
          </div>
        )}
        {!cwdError && sessions.length === 0 && (
          <div className="grid h-full place-items-center p-4 text-center text-xs text-muted-foreground">
            {cwd ? "Start an agent to open a terminal here." : "Waiting for the wiki folder…"}
          </div>
        )}
        {sessions.map((s) =>
          s.sessionId ? (
            <AgentTerminal isActive={activeTabId === s.tabId} key={s.sessionId} sessionId={s.sessionId} />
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

export default AgentSidebarPanel;
