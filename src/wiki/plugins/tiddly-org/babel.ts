/**
 * Adds a Run button to babel code blocks (sh, bash, python, node, filter) in view mode.
 * Hooks `postRender` on core's codeblock widget, the extension point core's highlight
 * plugin uses, so no core widget or template is replaced. Built to
 * `$:/plugins/tiddly-org/babel.js` (module-type: startup).
 */
import type { BabelLang, BabelRunRequest } from "../../../lib/api";
import type { TauriBridge } from "../../bridge";
import { BABEL_LANGUAGES, findCodeBlocks } from "./babel-core";
import { type RunnerDeps, runBlock } from "./babel-runner";
import { confirmRun, showMessage } from "./babel-ui";

type CodeBlockWidget = {
  language: string;
  domNodes: HTMLElement[];
  getAttribute(name: string): string;
  getVariable(name: string): string;
};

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
declare const require: (path: string) => {
  codeblock: { prototype: { postRender?: (this: CodeBlockWidget) => void } };
};
declare const exports: Record<string, unknown>;
declare const window: Window & {
  __TW_TAURI_BRIDGE__?: TauriBridge;
  parent: { __TW_TAURI_BRIDGE__?: TauriBridge };
};

const bridge = (): TauriBridge => {
  const found =
    window.__TW_TAURI_BRIDGE__ ?? window.parent?.__TW_TAURI_BRIDGE__;
  if (!found) throw new Error("Code blocks need the desktop app");
  return found;
};

const deps: RunnerDeps = {
  getText: (title) => $tw.wiki.getTiddlerText(title),
  getField: (title, field) => {
    const value = $tw.wiki.getTiddler(title)?.fields[field];
    return value === undefined ? undefined : String(value);
  },
  filter: (filter, vars) =>
    $tw.wiki.filterTiddlers(
      filter,
      $tw.rootWidget.makeFakeWidgetWithVariables(vars),
    ),
  setText: (title, text) => {
    $tw.wiki.addTiddler(
      new $tw.Tiddler(
        $tw.wiki.getTiddler(title),
        { text },
        $tw.wiki.getModificationFields(),
      ),
    );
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

const run = async (button: HTMLButtonElement, title: string, index: number) => {
  button.disabled = true;
  button.textContent = "Running…";
  const outcome = await runBlock(title, index, deps);
  button.disabled = false;
  button.textContent = "Run";
  if (outcome.status === "disabled")
    await showMessage("Code blocks are off", OFF_MESSAGE);
  if (outcome.status === "error")
    await showMessage("Code block failed", outcome.message);
};

const addRunButton = (widget: CodeBlockWidget) => {
  const lang = widget.language;
  if (!(BABEL_LANGUAGES as readonly string[]).includes(lang)) return;
  const title = widget.getVariable("currentTiddler");
  const tiddler = $tw.wiki.getTiddler(title);
  if (!tiddler || tiddler.fields["draft.of"]) return;
  const code = widget.getAttribute("code").replace(/\r?\n$/, "");
  const matches = findCodeBlocks($tw.wiki.getTiddlerText(title) ?? "").filter(
    (block) => block.lang === lang && block.code === code,
  );
  const pre = widget.domNodes[0];
  if (!matches.length || !pre) return;
  // Identical blocks: the nth rendered one is the nth in the text.
  const key = `${lang}:${matches[0].index}`;
  pre.setAttribute("data-babel-key", key);
  let scope: HTMLElement = pre;
  while (scope.parentElement && !scope.classList.contains("tc-tiddler-body"))
    scope = scope.parentElement;
  const nth = Array.from(
    scope.querySelectorAll(`pre[data-babel-key="${key}"]`),
  ).indexOf(pre);
  const block = matches[nth];
  if (!block) return;
  pre.classList.add("relative", "group");
  const button = pre.ownerDocument.createElement("button");
  button.type = "button";
  button.textContent = "Run";
  button.title = `Run this ${lang} block`;
  button.className =
    "tiddly-babel-run absolute right-2 top-2 rounded border bg-background px-2 py-0.5 font-sans text-xs shadow-sm";
  button.addEventListener("click", () => void run(button, title, block.index));
  pre.appendChild(button);
};

exports.name = "tiddly-org-babel";
exports.platforms = ["browser"];
exports.after = ["load-modules"];
exports.synchronous = true;
exports.startup = () => {
  const proto = require("$:/core/modules/widgets/codeblock.js").codeblock
    .prototype;
  const previous = proto.postRender;
  proto.postRender = function (this: CodeBlockWidget) {
    previous?.call(this);
    addRunButton(this);
  };
};
