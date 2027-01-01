import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useState, type ComponentProps } from "react";

import { SAVE_NOW_EVENT } from "../lib/save-now";
import { findCodeBlocks } from "../tiddly-org/babel-core";
import { runAndReport } from "../tiddly-org/babel-deps";
import { showMessage } from "../tiddly-org/babel-ui";
import { holdRunFocus } from "../tiddly-org/run-focus";
import { BabelCodeBlockBase, babelIndexAt, isMobileUserAgent, joinInfo, splitInfo } from "./babel-codeblock";

declare const $tw: {
  wiki: { getTiddlerText(title: string): string | undefined };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** True once the wiki text holds this block as the editor shows it (after a flush). */
const savedAs = async (title: string, index: number, info: string, code: string) => {
  const { lang, args } = splitInfo(info);
  // The editor holds typing back for up to two seconds.
  window.dispatchEvent(new Event(SAVE_NOW_EVENT));
  for (let attempt = 0; attempt < 5; attempt++) {
    const block = findCodeBlocks($tw.wiki.getTiddlerText(title) ?? "")[index];
    if (block && block.lang === lang && block.headerArgs === args && block.code === code) return true;
    await sleep(100);
  }
  return false;
};

/** A read-only note shows what a field holds as text. */
const ReadText = ({ value, className }: ComponentProps<"input">) =>
  value ? <span className={className}>{value}</span> : null;

const BabelCodeBlockView = ({ node, updateAttributes, editor, getPos, extension }: NodeViewProps) => {
  const [running, setRunning] = useState(false);
  const [stop, setStop] = useState<(() => void) | null>(null);
  const info = String(node.attrs.language ?? "");
  const { lang, args } = splitInfo(info);
  const title = String(extension.options.title ?? "");
  const org = extension.options.org !== false;
  const pos = typeof getPos === "function" ? getPos() : undefined;
  const index = pos === undefined ? -1 : babelIndexAt(editor.state.doc, pos);
  const canRun =
    editor.isEditable && org && index >= 0 && title && (lang === "filter" || !isMobileUserAgent(navigator.userAgent));

  const Field = (editor.isEditable ? "input" : ReadText) as "input";

  const run = async () => {
    // Read before the button is disabled, which drops its focus.
    const opener = document.activeElement;
    setRunning(true);
    try {
      if (await savedAs(title, index, info, node.textContent))
        await runAndReport(title, index, (next) => setStop(() => next), opener);
      else {
        holdRunFocus(opener)();
        await showMessage("Code block not saved yet", "Wait a moment and click Run again.");
      }
    } finally {
      setRunning(false);
      setStop(null);
    }
  };

  return (
    <NodeViewWrapper
      data-block="babelCodeBlock"
      className="my-2 min-w-40 rounded-[8px] border border-border bg-foreground/2"
    >
      {/* The header takes no part in a table column's width: only the editor has all of its controls. */}
      <div
        contentEditable={false}
        className="[contain:inline-size] flex items-center gap-2 border-b border-border px-2 py-1 font-mono text-xs empty:hidden"
      >
        <Field
          aria-label="Language"
          value={lang}
          onChange={(event) =>
            updateAttributes({
              language: joinInfo(event.target.value, args) || null,
            })
          }
          placeholder="language"
          className="w-20 rounded-sm bg-transparent text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        />
        {org ? (
          <Field
            aria-label="Header args"
            value={args}
            onChange={(event) =>
              updateAttributes({
                language: joinInfo(lang, event.target.value) || null,
              })
            }
            placeholder={index >= 0 ? ":results output" : ""}
            className="min-w-0 flex-1 rounded-sm bg-transparent text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          />
        ) : null}
        {canRun ? (
          <button
            type="button"
            disabled={running && !stop}
            onClick={() => {
              if (!stop) return void run();
              stop();
              setStop(null);
            }}
            title={`${stop ? "Stop" : "Run"} this ${lang} block`}
            className="tiddly-babel-run rounded border border-border bg-background px-2 py-0.5 font-sans text-xs shadow-sm"
          >
            {stop ? "Stop" : running ? "Running…" : "Run"}
          </button>
        ) : null}
      </div>
      <pre className="m-0 overflow-x-auto px-3 py-2 font-mono text-sm">
        <NodeViewContent<"code"> as="code" />
      </pre>
    </NodeViewWrapper>
  );
};

/** Code block with a language line; with `org` also header args, and a Run button for babel languages. */
export const BabelCodeBlock = BabelCodeBlockBase.extend<{ title: string; org: boolean }>({
  addOptions() {
    return { ...this.parent?.(), title: "", org: true } as ReturnType<NonNullable<typeof this.parent>> & {
      title: string;
      org: boolean;
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(BabelCodeBlockView);
  },
});
