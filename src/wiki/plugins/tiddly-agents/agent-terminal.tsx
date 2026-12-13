import { useEffect, useRef } from "react";
import "./queue-microtask-polyfill";
import type { Terminal as TerminalType } from "@xterm/xterm";
import type { FitAddon as FitAddonType } from "@xterm/addon-fit";

import { cn } from "../lib/utils";
import { xtermThemeForMode, TERMINAL_FONT_FAMILY } from "./terminal-theme";
import { requireTerminalBridge } from "./bridge";

const XTERM_STYLE_ELEMENT_ID = "tiddly-agents-xterm-css";

function ensureXtermStylesInjected(css: string): void {
  if (typeof document === "undefined") return;
  if (document.getElementById(XTERM_STYLE_ELEMENT_ID)) return;
  const style = document.createElement("style");
  style.id = XTERM_STYLE_ELEMENT_ID;
  style.textContent = css;
  document.head.appendChild(style);
}

function isDarkMode(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.classList.contains("dark");
}

/** Notifies `onChange` whenever `document.documentElement`'s `class` attribute changes
 *  (the wiki iframe's own dark-mode toggle applies/removes `.dark` directly on this
 *  document -- see Wiki.tsx's `applyThemeModeClass(isDark, iframeDoc)` -- there's no
 *  Tauri event to listen for from inside the iframe). */
function observeThemeClass(onChange: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

export interface AgentTerminalProps {
  sessionId: string;
  isActive: boolean;
  className?: string;
  /**
   * When set, the terminal doesn't talk to the Tauri backend at all: no
   * `terminal_write`/`terminal_resize` bridge calls, no output/exit subscription. It
   * just writes this text to xterm.js on mount and locally echoes whatever the user
   * types. Used to render a populated-looking terminal for screenshot/QA use without a
   * real PTY session behind it.
   */
  stubOutput?: string;
}

/**
 * One xterm.js instance bound to a single PTY session, driven entirely through
 * `window.__TW_TAURI_BRIDGE__` (this component runs inside the wiki iframe, which has
 * no direct Tauri IPC of its own -- see AGENTS.md's "Bridge Surface" section).
 *
 * `@xterm/xterm` is loaded via a dynamic `import()` inside the mount effect rather than
 * a static top-level import. TiddlyWiki executes every bundled widget module's top-level
 * code once at wiki boot (both in the Node CLI build and in the browser/jsdom) to
 * register its exports, regardless of whether the widget ever renders -- and xterm.js
 * eagerly builds an ANSI color table using an offscreen `<canvas>` the moment one of its
 * internal renderer modules is first evaluated. A static import would run that at boot
 * time for every wiki window, breaking in any host without full canvas support (Node,
 * jsdom-based tests). Deferring the import to this effect means it only runs once a
 * terminal actually mounts.
 */
export function AgentTerminal({ sessionId, isActive, className, stubOutput }: AgentTerminalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<TerminalType | null>(null);
  const fitRef = useRef<FitAddonType | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    let cancelled = false;
    let cleanup: (() => void) | null = null;

    (async () => {
      const [{ Terminal }, { FitAddon }, { default: xtermCss }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
        import("@xterm/xterm/css/xterm.css"),
      ]);
      if (cancelled || !containerRef.current) return;
      ensureXtermStylesInjected(xtermCss);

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

      const stopThemeObserver = observeThemeClass(() => {
        term.options.theme = xtermThemeForMode(isDarkMode());
      });

      if (stubOutput !== undefined) {
        term.write(stubOutput);
        const onData = term.onData((data) => term.write(data));
        cleanup = () => {
          onData.dispose();
          stopThemeObserver();
          term.dispose();
        };
        return;
      }

      const bridge = requireTerminalBridge();

      const onData = term.onData((data) => {
        void bridge.terminal_write(sessionId, data);
      });

      let resizeFrame = 0;
      const resizeObserver = new ResizeObserver(() => {
        cancelAnimationFrame(resizeFrame);
        resizeFrame = requestAnimationFrame(() => {
          fitAddon.fit();
          void bridge.terminal_resize(sessionId, term.cols, term.rows);
        });
      });
      resizeObserver.observe(containerRef.current);

      const unsubscribe = bridge.terminal_subscribe(
        (payload) => {
          if (payload.sessionId !== sessionId) return;
          term.write(payload.data);
        },
        (payload) => {
          if (payload.sessionId !== sessionId) return;
          term.write("\r\n\x1b[2m[session ended]\x1b[0m\r\n");
        },
      );

      cleanup = () => {
        onData.dispose();
        resizeObserver.disconnect();
        unsubscribe();
        stopThemeObserver();
        term.dispose();
      };
    })();

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [sessionId, stubOutput]);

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
