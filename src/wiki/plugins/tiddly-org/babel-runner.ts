// The Run flow for one babel block, with the wiki and Tauri calls injected so it can be
// tested. Process languages need the device setting, then trust (or a confirm dialog);
// `filter` blocks run in the wiki and need neither. Called only from a user's Run click.

import {
  type BabelLanguage,
  expandVars,
  findCodeBlocks,
  parseHeaderArgs,
  resolveVars,
  writeResults,
} from "./babel-core";

export type BabelBlockRef = {
  title: string;
  lang: string;
  headerArgs: string;
  code: string;
};

export type BabelRunResponse = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  /** For `:results value`, when the code ran to its end. */
  value?: string | null;
  timedOut: boolean;
  stopped?: boolean;
  /** The run ended the session it was in. */
  sessionEnded?: boolean;
  truncated: boolean;
  durationMs: number;
};

export type ConfirmPrompt = {
  title: string;
  lang: BabelLanguage;
  interpreter: string;
  dir: string;
  session?: string;
  code: string;
};

export type RunnerDeps = {
  getText: (title: string) => string | undefined;
  getField: (title: string, field: string) => string | undefined;
  filter: (filter: string, vars: Record<string, string>) => string[];
  setText: (title: string, text: string) => void;
  settings: () => Promise<{ enabled: boolean }>;
  trustCheck: (block: BabelBlockRef) => Promise<{ hash: string; trusted: boolean }>;
  trustGrant: (block: BabelBlockRef) => Promise<unknown>;
  run: (
    request: BabelBlockRef & { dir?: string; timeoutMs?: number; value?: boolean; session?: string; runId?: string },
  ) => Promise<BabelRunResponse>;
  confirm: (prompt: ConfirmPrompt) => Promise<"once" | "trust" | "cancel">;
};

export type RunOutcome =
  | { status: "disabled" }
  | { status: "cancelled" }
  | { status: "stopped"; sessionEnded?: boolean }
  | { status: "done"; output: string }
  | { status: "changed"; message: string }
  | { status: "error"; message: string };

/** Interpreter babel_run starts for each process language (mirrors babel.rs). */
export const INTERPRETERS: Record<Exclude<BabelLanguage, "filter">, string> = {
  sh: "sh",
  bash: "bash",
  python: "python3",
  node: "node",
};

const joinLines = (a: string, b: string) => (!a || a.endsWith("\n") ? a + b : `${a}\n${b}`);

// Terminal escape sequences: CSI (colours, cursor moves), OSC (links, titles) and charset choices (`tput sgr0`).
// No two neighbouring parts match the same character, so long output stays linear.
// biome-ignore lint/suspicious/noControlCharactersInRegex: ESC and BEL are what it looks for.
const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[ -/]+[0-~])/g;
const plainText = (output: string) => output.replace(ANSI, "");

/** stdout, then stderr, without escape sequences, then one line per abnormal end. */
export const formatOutput = (response: BabelRunResponse): string => {
  let out = joinLines(plainText(response.stdout), plainText(response.stderr));
  if (response.timedOut) out = joinLines(out, "[timed out]");
  else if (response.exitCode !== 0) out = joinLines(out, `[exit ${response.exitCode}]`);
  if (response.truncated) out = joinLines(out, "[output truncated]");
  if (response.sessionEnded) out = joinLines(out, "[session ended]");
  return out;
};

/** What a block gives. Its value only when it did not fail; for a shell, the exit status is the value. */
const resultOf = (response: BabelRunResponse, lang: BabelLanguage): string =>
  typeof response.value === "string" && (response.exitCode === 0 || lang === "sh" || lang === "bash")
    ? response.value
    : formatOutput(response);

const blocksOf = (deps: RunnerDeps, title: string) =>
  findCodeBlocks(deps.getText(title) ?? "", deps.getField(title, "type"));

const blockAt = (deps: RunnerDeps, title: string, index: number) =>
  blocksOf(deps, title).find((block) => block.index === index);

export const runBlock = async (title: string, index: number, deps: RunnerDeps): Promise<RunOutcome> => {
  try {
    const blocks = blocksOf(deps, title);
    const block = blocks.find((candidate) => candidate.index === index);
    if (!block) return { status: "error", message: "Code block not found" };
    const args = parseHeaderArgs(block.headerArgs);
    const vars = resolveVars(args.vars, blocks, {
      getField: deps.getField,
      filter: (filter) => deps.filter(filter, {}),
    });

    let output: string;
    if (block.lang === "filter") {
      output = deps.filter(block.code, vars).join("\n");
    } else {
      if (!(await deps.settings()).enabled) return { status: "disabled" };
      const ref = {
        title,
        lang: block.lang,
        headerArgs: block.headerArgs,
        code: expandVars(block.lang, block.code, vars),
      };
      if (!(await deps.trustCheck(ref)).trusted) {
        const choice = await deps.confirm({
          title,
          lang: block.lang,
          interpreter: INTERPRETERS[block.lang],
          dir: args.dir ?? "",
          session: args.session,
          code: ref.code,
        });
        if (choice === "cancel") return { status: "cancelled" };
        if (choice === "trust") await deps.trustGrant(ref);
      }
      const value = args.results.mode === "value";
      const response = await deps.run({
        ...ref,
        dir: args.dir,
        timeoutMs: args.timeoutMs,
        value,
        session: args.session,
      });
      if (response.stopped) return { status: "stopped", sessionEnded: response.sessionEnded };
      output = resultOf(response, block.lang);
      // With no results block, the dialog is the only sign of a failure.
      if (args.results.mode === "silent" && (response.timedOut || response.exitCode !== 0))
        return { status: "error", message: output };
    }

    if (args.results.mode !== "silent") {
      const current = blockAt(deps, title, index);
      if (!current || current.code !== block.code || current.headerArgs !== block.headerArgs) {
        return {
          status: "changed",
          message: "The code block changed while it ran; results were not written.",
        };
      }
      deps.setText(title, writeResults(deps.getText(title) ?? "", current, output, args.results.insert));
    }
    return { status: "done", output: output.replace(/\n$/, "") };
  } catch (error) {
    return {
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    };
  }
};
