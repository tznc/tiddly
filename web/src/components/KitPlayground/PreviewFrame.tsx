import { useColorMode } from "@docusaurus/theme-common";
import { type ReactNode, useEffect, useRef } from "react";
import { isHeightMessage, KIT_PREVIEW_PATH, KIT_PREVIEW_SANDBOX, type ShowMessage } from "@site/src/lib/kit-preview";
import styles from "./styles.module.css";

/** Renders `code` in a sandboxed frame with the app's styles. */
export default function PreviewFrame(props: { code: string; title: string; bordered?: boolean }): ReactNode {
  const { code, title, bordered } = props;
  const dark = useColorMode().colorMode === "dark";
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

  const preview = (
    <iframe
      ref={frame}
      className={styles.preview}
      loading="lazy"
      sandbox={KIT_PREVIEW_SANDBOX}
      src={KIT_PREVIEW_PATH}
      title={title}
    />
  );
  return bordered ? <div className={styles.playground}>{preview}</div> : preview;
}
