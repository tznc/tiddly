// Wiki and Tauri wiring for the babel Run flow, shared by the rendered-code-block button
// (babel.ts) and the editor's code block (tiddly-editor).
import type { BabelLang, BabelRunRequest } from "../../../lib/api";
import type { TauriBridge } from "../../bridge";
import { showNotice } from "../lib/notice";
import { SAVE_NOW_EVENT } from "../lib/save-now";
import { type RunnerDeps, runBlock } from "./babel-runner";
import { confirmRun, showMessage } from "./babel-ui";
import { holdRunFocus } from "./run-focus";

declare const $tw: {
  browser: boolean;
  Tiddler: new (...fields: unknown[]) => unknown;
  rootWidget: {
    makeFakeWidgetWithVariables(vars: Record<string, string>): unknown;
  };
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string): string | undefined;
    filterTiddlers(filter: string, widget?: unknown): string[];
    addTiddler(tiddler: unknown): void;
    getModificationFields(): Record<string, unknown>;
  };
};
declare const window: Window & {
  __TW_TAURI_BRIDGE__?: TauriBridge;
  parent: { __TW_TAURI_BRIDGE__?: TauriBridge };
};

const bridge = (): TauriBridge => {
  const found = window.__TW_TAURI_BRIDGE__ ?? window.parent?.__TW_TAURI_BRIDGE__;
  if (!found) throw new Error("Code blocks need the desktop app");
  return found;
};

const deps: RunnerDeps = {
  getText: (title) => {
    // The editor holds the last typed words back for a moment.
    window.dispatchEvent(new Event(SAVE_NOW_EVENT));
    return $tw.wiki.getTiddlerText(title);
  },
  getField: (title, field) => {
    const value = $tw.wiki.getTiddler(title)?.fields[field];
    return value === undefined ? undefined : String(value);
  },
  filter: (filter, vars) => $tw.wiki.filterTiddlers(filter, $tw.rootWidget.makeFakeWidgetWithVariables(vars)),
  setText: (title, text) => {
    $tw.wiki.addTiddler(new $tw.Tiddler($tw.wiki.getTiddler(title), { text }, $tw.wiki.getModificationFields()));
  },
  settings: () => bridge().babel_settings_get(),
  trustCheck: (block) => bridge().babel_trust_check(block),
  trustGrant: (block) => bridge().babel_trust_grant(block),
  run: (request) =>
    bridge().babel_run({
      ...request,
      lang: request.lang as BabelLang,
    } as BabelRunRequest),
  confirm: confirmRun,
};

const OFF_MESSAGE =
  "Running code blocks is off on this device. To turn it on, open Settings and switch on “Allow code blocks to run on this device”.";

/**
 * Runs the block and shows a dialog when it is off on this device or fails. `onStart` gets
 * the way to stop it, once there is a program to stop. `opener` is the Run button, for the focus.
 */
export const runAndReport = async (
  title: string,
  index: number,
  onStart?: (stop: () => void) => void,
  opener = document.activeElement,
) => {
  const release = holdRunFocus(opener);
  try {
    const outcome = await runBlock(title, index, {
      ...deps,
      run: (request) => {
        const runId = crypto.randomUUID();
        onStart?.(() => {
          bridge()
            .babel_stop(runId)
            .catch((error) => showMessage("Could not stop the code block", String(error)));
        });
        return deps.run({ ...request, runId });
      },
    });
    if (outcome.status === "stopped")
      showNotice({
        text: `Run stopped${outcome.sessionEnded ? " and its session ended" : ""}. The old results are unchanged.`,
      });
    if (outcome.status === "disabled") await showMessage("Code blocks are off", OFF_MESSAGE);
    // A notice, not a dialog: the user may still be typing in the block.
    if (outcome.status === "changed") showNotice({ text: outcome.message });
    if (outcome.status === "error") await showMessage("Code block failed", outcome.message);
    return outcome;
  } finally {
    release();
  }
};
