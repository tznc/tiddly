import { useColorMode } from "@docusaurus/theme-common";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { isHeightMessage, KIT_PREVIEW_PATH, KIT_PREVIEW_SANDBOX, type ShowMessage } from "@site/src/lib/kit-preview";
import styles from "./styles.module.css";

/** A UI kit example on a docs page: the rendered result above an editor.
 * Edits re-render at once; the result runs in a sandboxed frame with the app's styles. */
export default function KitPlayground({ code: initial, number }: { code: string; number: number }): ReactNode {
  const id = useId();
  const [code, setCode] = useState(initial);
  const dark = useColorMode().colorMode === "dark";
  const editor = useRef<HTMLTextAreaElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const show = useRef(() => {});
  show.current = () => {
    const message: ShowMessage = { type: "tiddly-ui-preview:show", code, dark };
    // "*": the sandboxed frame's opaque origin matches no other target.
    frame.current?.contentWindow?.postMessage(message, "*");
  };

  useEffect(() => show.current(), [code, dark]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || !isHeightMessage(event.data)) return;
      if (event.data.height === 0) return show.current();
      frame.current.style.height = `${event.data.height}px`;
      frame.current.style.visibility = "visible";
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const reset = () => {
    setCode(initial);
    editor.current?.focus();
  };

  return (
    <div className={styles.playground}>
      <iframe
        ref={frame}
        className={styles.preview}
        loading="lazy"
        sandbox={KIT_PREVIEW_SANDBOX}
        src={KIT_PREVIEW_PATH}
        title={`Example ${number}`}
      />
      <div className={styles.editorBar}>
        <label htmlFor={id}>Edit example {number}</label>
        {code !== initial && (
          <button className="button button--secondary button--sm" onClick={reset} type="button">
            Reset
          </button>
        )}
      </div>
      <textarea
        ref={editor}
        className={styles.editor}
        id={id}
        onChange={(event) => setCode(event.currentTarget.value)}
        rows={initial.split("\n").length}
        spellCheck={false}
        value={code}
        wrap="off"
      />
    </div>
  );
}
