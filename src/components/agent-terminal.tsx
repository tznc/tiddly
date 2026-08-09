import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

import { cn } from "../lib/utils";
import { xtermThemeForMode, TERMINAL_FONT_FAMILY } from "../lib/terminal-theme";
import { terminalResize, terminalWrite } from "../lib/api";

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

export interface AgentTerminalProps {
  sessionId: string;
  isActive: boolean;
  className?: string;
}

/**
 * One xterm.js instance bound to a single PTY session's Tauri events.
 *
 * Pure view over a `sessionId`: mounts xterm.js, wires input/resize back to
 * the backend, and applies the app's light/dark theme. Session lifecycle
 * (spawning, tabs, provider selection) lives in `AgentTerminalPanel`, kept
 * out of this component so it stays screenshot/QA-able on its own.
 */
export function AgentTerminal({ sessionId, isActive, className }: AgentTerminalProps) {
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
      className={cn("absolute inset-0 p-2", !isActive && "hidden", className)}
      data-testid="agent-terminal"
      ref={containerRef}
    />
  );
}

export default AgentTerminal;
