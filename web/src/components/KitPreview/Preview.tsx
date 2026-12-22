import { type ReactNode, useEffect, useRef, useState } from "react";
import { LiveError, LivePreview, LiveProvider } from "react-live";
import * as kit from "@tiddly/ui-kit";
import {
  createMemoryWiki,
  decodePreview,
  type HeightMessage,
  isShowMessage,
  rendersItself,
} from "@site/src/lib/kit-preview";

// What an example can use: every kit export, as a plugin gets from
// require("$:/plugins/tiddly-ui/kit.js"), plus `kit` itself, React's hooks and
// `wiki`, an in-memory stand-in for the widget's `this.wiki`.
const scope = {
  ...kit,
  kit,
  useState: kit.React.useState,
  useEffect: kit.React.useEffect,
  useRef: kit.React.useRef,
  useCallback: kit.React.useCallback,
  wiki: createMemoryWiki({ "Reading list": "Dune" }),
};

const applyTheme = (dark: boolean) => {
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.dataset.theme = dark ? "dark" : "light";
};

export default function Preview(): ReactNode {
  const [preview, setPreview] = useState(() => decodePreview(window.location.hash));
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent) return;
      if (isShowMessage(event.data)) setPreview({ code: event.data.code, dark: event.data.dark });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => applyTheme(preview.dark), [preview.dark]);

  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const post = () => {
      const message: HeightMessage = {
        type: "tiddly-ui-preview:height",
        height: Math.ceil(node.getBoundingClientRect().height),
      };
      window.parent.postMessage(message, window.location.origin);
    };
    const observer = new ResizeObserver(post);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={frame} style={{ padding: 24, background: "var(--background)", color: "var(--foreground)" }}>
      <LiveProvider code={preview.code} scope={scope} noInline={rendersItself(preview.code)}>
        <LivePreview />
        <LiveError style={{ color: "var(--destructive)", fontSize: 13, whiteSpace: "pre-wrap" }} />
      </LiveProvider>
    </div>
  );
}
