import type {
  AiEvent,
  AiKeyStatus,
  AiProvider,
  AiProviderStatus,
  AiRunRequest,
  AiUsage,
  ByokProvider,
  HostedModel,
} from "../../../lib/api";

export type {
  AiEvent,
  AiKeyStatus,
  AiProvider,
  AiProviderStatus,
  AiUsage,
  ByokProvider,
  HostedModel,
} from "../../../lib/api";

export interface AiEventPayload {
  runId: string;
  event: AiEvent;
}

export interface AiExitPayload {
  runId: string;
  exitCode: number | null;
  error: string | null;
}

export interface AiBridge {
  tw_get_status: () => Promise<{ wikiRootPath: string | null }>;
  ai_run: (request: AiRunRequest) => Promise<{ runId: string }>;
  ai_cancel: (runId: string) => Promise<void>;
  ai_provider_status: (provider: AiProvider) => Promise<AiProviderStatus>;
  ai_subscribe: (onEvent: (payload: AiEventPayload) => void, onExit: (payload: AiExitPayload) => void) => () => void;
  ai_hosted_models?: () => Promise<HostedModel[]>;
  ai_test_connection?: (provider: ByokProvider) => Promise<string[]>;
  ai_usage?: () => Promise<AiUsage>;
  ai_key_status?: () => Promise<AiKeyStatus[]>;
  ai_set_key?: (provider: ByokProvider, key: string, baseUrl?: string) => Promise<void>;
  ai_clear_key?: (provider: ByokProvider) => Promise<void>;
}

type OptionalBridgeKey =
  "ai_hosted_models" | "ai_test_connection" | "ai_usage" | "ai_key_status" | "ai_set_key" | "ai_clear_key";

/** The bridge method, or an error naming it when the shell lacks it. */
const bridgeMethod = <K extends OptionalBridgeKey>(key: K): NonNullable<AiBridge[K]> => {
  const method = requireAiBridge()[key];
  if (typeof method !== "function") throw new Error(`AI bridge is unavailable: ${key} API is missing.`);
  return method as NonNullable<AiBridge[K]>;
};

declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: Partial<AiBridge> };

export const requireAiBridge = (): AiBridge => {
  const bridge = window.__TW_TAURI_BRIDGE__;
  if (!bridge) throw new Error("AI bridge is unavailable: window.__TW_TAURI_BRIDGE__ is missing.");
  const required: (keyof AiBridge)[] = ["tw_get_status", "ai_run", "ai_cancel", "ai_provider_status", "ai_subscribe"];
  for (const key of required) {
    if (typeof bridge[key] !== "function") throw new Error(`AI bridge is unavailable: ${key} API is missing.`);
  }
  return bridge as AiBridge;
};

export interface AiRunOptions {
  cwd: string;
  prompt: string;
  provider?: AiProvider;
  /** Continue an earlier conversation: the `providerSessionId` of a previous result. */
  resumeSessionId?: string;
  model?: string;
  systemPrompt?: string;
  /** Offer Tiddly's chat tools (`open_chat`) to the agent. */
  chatTools?: boolean;
  onEvent?: (event: AiEvent) => void;
  signal?: AbortSignal;
}

export interface AiRunResult {
  text: string;
  providerSessionId: string | null;
  costUsd: number | null;
  /** True when the agent used a file-writing tool, so the wiki should resync from disk. */
  editedFiles: boolean;
}

/** A failed run, with the id that resumes its conversation when the provider gave one. */
export type AiRunError = Error & { providerSessionId?: string | null };

const FILE_WRITING_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);

/** Starts one headless run and resolves with its final result. */
export const runAi = (bridge: AiBridge, options: AiRunOptions): Promise<AiRunResult> =>
  new Promise((resolve, reject) => {
    const { onEvent, signal, provider = "claude", ...rest } = options;
    const request: AiRunRequest = { provider, ...rest };
    let runId: string | null = null;
    // Events can arrive before `ai_run` returns the run id; hold them until it does.
    const pending: (() => void)[] = [];
    let done: Extract<AiEvent, { kind: "done" }> | null = null;
    let editedFiles = false;
    let settled = false;

    const settle = (action: () => void) => {
      if (settled) return;
      settled = true;
      unsubscribe();
      signal?.removeEventListener("abort", onAbort);
      action();
    };
    const handleEvent = (event: AiEvent) => {
      if (event.kind === "toolUse" && FILE_WRITING_TOOLS.has(event.name)) editedFiles = true;
      if (event.kind === "done") done = event;
      onEvent?.(event);
    };
    const handleExit = ({ exitCode, error }: AiExitPayload) => {
      const result = done;
      if (result && !result.isError) {
        const { result: text, providerSessionId, costUsd } = result;
        settle(() => resolve({ text, providerSessionId, costUsd, editedFiles }));
      } else {
        const message = result?.result || error || `AI run exited with code ${exitCode ?? "unknown"}`;
        const failure: AiRunError = new Error(message);
        failure.providerSessionId = result?.providerSessionId;
        settle(() => reject(failure));
      }
    };
    const whenKnown = (id: string, action: () => void) => {
      if (runId === null) pending.push(() => runId === id && action());
      else if (runId === id) action();
    };
    const unsubscribe = bridge.ai_subscribe(
      (payload) => whenKnown(payload.runId, () => handleEvent(payload.event)),
      (payload) => whenKnown(payload.runId, () => handleExit(payload)),
    );
    const onAbort = () => {
      if (runId) void bridge.ai_cancel(runId);
      settle(() => reject(new Error("AI run cancelled")));
    };
    signal?.addEventListener("abort", onAbort);

    bridge.ai_run(request).then(
      (info) => {
        runId = info.runId;
        if (signal?.aborted || settled) {
          void bridge.ai_cancel(info.runId);
          return;
        }
        pending.splice(0).forEach((replay) => replay());
      },
      (error: unknown) => settle(() => reject(error instanceof Error ? error : new Error(String(error)))),
    );
  });

export interface TiddlyAiApi {
  /** Runs a prompt in the open wiki's folder. The agent may edit tiddler files. */
  run: (options: Omit<AiRunOptions, "cwd">) => Promise<AiRunResult>;
  /** Runs a prompt and resolves with the final text only. */
  complete: (prompt: string, options?: Omit<AiRunOptions, "cwd" | "prompt">) => Promise<string>;
  status: (provider?: AiProvider) => Promise<AiProviderStatus>;
  /** Hosted catalogue; paid models are `locked` on the free plan. */
  hostedModels?: () => Promise<HostedModel[]>;
  /** Model ids an own-key provider offers, using the saved key. */
  listModels?: (provider: ByokProvider) => Promise<string[]>;
  /** Hosted plan and this month's token usage; fails when signed out. */
  usage?: () => Promise<AiUsage>;
  /** Own-key storage in the OS keychain; status never includes the key. */
  keys?: {
    status: () => Promise<AiKeyStatus[]>;
    set: (provider: ByokProvider, key: string, baseUrl?: string) => Promise<void>;
    clear: (provider: ByokProvider) => Promise<void>;
  };
}

interface TwHost {
  tiddlyAi?: TiddlyAiApi;
  syncer?: { syncFromServer?: () => void };
}

/** Installs `$tw.tiddlyAi`, the JS API other plugins use to call the user's coding agent. */
export const installTiddlyAi = (tw: TwHost): TiddlyAiApi => {
  const run: TiddlyAiApi["run"] = async (options) => {
    const bridge = requireAiBridge();
    const { wikiRootPath } = await bridge.tw_get_status();
    if (!wikiRootPath) throw new Error("No wiki folder is open.");
    const result = await runAi(bridge, { ...options, cwd: wikiRootPath });
    if (result.editedFiles) tw.syncer?.syncFromServer?.();
    return result;
  };
  const api: TiddlyAiApi = {
    run,
    complete: async (prompt, options) => (await run({ ...options, prompt })).text,
    status: (provider = "claude") => requireAiBridge().ai_provider_status(provider),
    hostedModels: () => bridgeMethod("ai_hosted_models")(),
    listModels: (provider) => bridgeMethod("ai_test_connection")(provider),
    usage: () => bridgeMethod("ai_usage")(),
    keys: {
      status: () => bridgeMethod("ai_key_status")(),
      set: (provider, key, baseUrl) => bridgeMethod("ai_set_key")(provider, key, baseUrl),
      clear: (provider) => bridgeMethod("ai_clear_key")(provider),
    },
  };
  tw.tiddlyAi = api;
  return api;
};
