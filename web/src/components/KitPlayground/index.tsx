import { type ReactNode, useId, useRef, useState } from "react";
import PreviewFrame from "./PreviewFrame";
import styles from "./styles.module.css";

/** A UI kit example on a docs page: the rendered result above an editor.
 * Edits re-render at once; the result runs in a sandboxed frame with the app's styles. */
export default function KitPlayground({ code: initial, number }: { code: string; number: number }): ReactNode {
  const id = useId();
  const [code, setCode] = useState(initial);
  const editor = useRef<HTMLTextAreaElement>(null);

  const reset = () => {
    setCode(initial);
    editor.current?.focus();
  };

  return (
    <div className={styles.playground}>
      <PreviewFrame code={code} title={`Example ${number}`} />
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
