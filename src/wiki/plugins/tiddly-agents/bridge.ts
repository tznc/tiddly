export type AgentProvider = "cursor" | "claude" | "codex";

export interface TerminalSessionInfo {
  sessionId: string;
  provider: AgentProvider;
  cwd: string;
}

export interface TerminalOutputPayload {
  sessionId: string;
  data: string;
}

export interface TerminalExitPayload {
  sessionId: string;
}

type OutputHandler = (payload: TerminalOutputPayload) => void;
type ExitHandler = (payload: TerminalExitPayload) => void;

export interface TerminalBridge {
  tw_get_status: () => Promise<{ wikiRootPath: string | null }>;
  terminal_spawn: (
    provider: AgentProvider,
    cwd: string,
    cols: number,
    rows: number,
  ) => Promise<TerminalSessionInfo>;
  terminal_write: (sessionId: string, data: string) => Promise<void>;
  terminal_resize: (sessionId: string, cols: number, rows: number) => Promise<void>;
  terminal_kill: (sessionId: string) => Promise<void>;
  /** Registers output/exit callbacks against the outer shell's Tauri event listeners
   *  (the iframe has no Tauri IPC of its own -- see AGENTS.md's "Bridge Surface"). Returns
   *  an unsubscribe function. */
  terminal_subscribe: (onOutput: OutputHandler, onExit: ExitHandler) => () => void;
}

declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: Partial<TerminalBridge> };

const BRIDGE_MISSING_ERROR = "Terminal bridge is unavailable: window.__TW_TAURI_BRIDGE__ is missing.";

function missingApiError(name: string): string {
  return `Terminal bridge is unavailable: ${name} API is missing.`;
}

export function requireTerminalBridge(): TerminalBridge {
  const bridge = window.__TW_TAURI_BRIDGE__;
  if (!bridge) throw new Error(BRIDGE_MISSING_ERROR);
  const required: (keyof TerminalBridge)[] = [
    "tw_get_status",
    "terminal_spawn",
    "terminal_write",
    "terminal_resize",
    "terminal_kill",
    "terminal_subscribe",
  ];
  for (const key of required) {
    if (typeof bridge[key] !== "function") throw new Error(missingApiError(key));
  }
  return bridge as TerminalBridge;
}
