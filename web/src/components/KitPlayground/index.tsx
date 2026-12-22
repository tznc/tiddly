import {useColorMode} from '@docusaurus/theme-common';
import {type ReactNode, useEffect, useId, useRef, useState} from 'react';
import {encodePreview, isHeightMessage, KIT_PREVIEW_PATH, type ShowMessage} from '@site/src/lib/kit-preview';
import styles from './styles.module.css';

/** A UI kit example on a docs page: the rendered result above an editor.
 * Edits re-render at once; the result runs in a frame with the app's styles. */
export default function KitPlayground({code: initial}: {code: string}): ReactNode {
  const id = useId();
  const code = useRef(initial);
  // The frame's first example; later ones arrive as messages (src/lib/kit-preview.ts).
  const [src] = useState(() => `${KIT_PREVIEW_PATH}${encodePreview({code: initial, dark: false})}`);
  const frame = useRef<HTMLIFrameElement>(null);
  const colorMode = useColorMode().colorMode;
  const dark = useRef(colorMode === 'dark');
  dark.current = colorMode === 'dark';

  const show = (next: string) => {
    code.current = next;
    const message: ShowMessage = {type: 'tiddly-ui-preview:show', code: next, dark: dark.current};
    frame.current?.contentWindow?.postMessage(message, window.location.origin);
  };

  useEffect(() => show(code.current), [colorMode]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source === frame.current?.contentWindow && isHeightMessage(event.data)) {
        // The first height also says the preview listens: send it the current example.
        if (!frame.current.style.height) show(code.current);
        frame.current.style.height = `${event.data.height}px`;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  return (
    <div className={styles.playground}>
      <iframe
        ref={frame}
        className={styles.preview}
        src={src}
        title="Live example"
      />
      <label className={styles.editorLabel} htmlFor={id}>
        Live editor
      </label>
      <textarea
        className={styles.editor}
        defaultValue={initial}
        id={id}
        onChange={(event) => show(event.currentTarget.value)}
        rows={initial.split('\n').length}
        spellCheck={false}
        wrap="off"
      />
    </div>
  );
}
