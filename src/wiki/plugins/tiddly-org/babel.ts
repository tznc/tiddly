/**
 * Adds a Run button to babel code blocks (sh, bash, python, node, filter) in view mode.
 * Hooks `postRender` on core's codeblock widget, the extension point core's highlight
 * plugin uses, so no core widget or template is replaced. Built to
 * `$:/plugins/tiddly-org/babel.js` (module-type: startup).
 */
import { BABEL_LANGUAGES, findCodeBlocks } from "./babel-core";
import { runAndReport } from "./babel-deps";

type CodeBlockWidget = {
  language: string;
  domNodes: HTMLElement[];
  getAttribute(name: string): string;
  getVariable(name: string): string;
};

declare const $tw: {
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string): string | undefined;
  };
};
declare const require: (path: string) => {
  codeblock: { prototype: { postRender?: (this: CodeBlockWidget) => void } };
};
declare const exports: Record<string, unknown>;

const stops = new WeakMap<HTMLButtonElement, () => void>();

const show = (button: HTMLButtonElement, label: string) => {
  button.textContent = label;
  button.disabled = label === "Running…";
};

const run = async (button: HTMLButtonElement, title: string, index: number) => {
  const stop = stops.get(button);
  show(button, "Running…");
  if (stop) {
    stops.delete(button);
    return stop();
  }
  await runAndReport(title, index, (next) => {
    stops.set(button, next);
    show(button, "Stop");
  });
  stops.delete(button);
  show(button, "Run");
};

const addRunButton = (widget: CodeBlockWidget) => {
  const lang = widget.language;
  if (!(BABEL_LANGUAGES as readonly string[]).includes(lang)) return;
  const title = widget.getVariable("currentTiddler");
  const tiddler = $tw.wiki.getTiddler(title);
  if (!tiddler || tiddler.fields["draft.of"]) return;
  const code = widget.getAttribute("code").replace(/\r?\n$/, "");
  const matches = findCodeBlocks($tw.wiki.getTiddlerText(title) ?? "", tiddler.fields.type).filter(
    (block) => block.lang === lang && block.code === code,
  );
  const pre = widget.domNodes[0];
  if (!matches.length || !pre) return;
  // Identical blocks: the nth rendered one is the nth in the text.
  const key = `${lang}:${matches[0].index}`;
  pre.setAttribute("data-babel-key", key);
  let scope: HTMLElement = pre;
  while (scope.parentElement && !scope.classList.contains("tc-tiddler-body")) scope = scope.parentElement;
  const nth = Array.from(scope.querySelectorAll(`pre[data-babel-key="${key}"]`)).indexOf(pre);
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
  const proto = require("$:/core/modules/widgets/codeblock.js").codeblock.prototype;
  const previous = proto.postRender;
  proto.postRender = function (this: CodeBlockWidget) {
    previous?.call(this);
    addRunButton(this);
  };
};
