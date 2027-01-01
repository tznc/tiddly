import { type ReactNode, useEffect, useRef, useState } from "react";
import { LiveError, LivePreview, LiveProvider } from "react-live";
import * as kit from "@tiddly/ui-kit";
import { createMemoryWiki, type HeightMessage, isShowMessage, rendersItself } from "@site/src/lib/kit-preview";
import Flashcards from "./Flashcards";

// What an example can use: every kit export, as a plugin gets from
// require("$:/plugins/tiddly-app-ui/kit.js"), plus `kit` itself, React's hooks and
// `wiki`, an in-memory stand-in for the widget's `this.wiki`. `Flashcards` is for the docs of that
// plugin (src/components/FlashcardExample).
const scope = {
  ...kit,
  kit,
  Flashcards,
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
  const [code, setCode] = useState<string>();
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent) return;
      if (!isShowMessage(event.data)) return;
      applyTheme(event.data.dark);
      setCode(event.data.code);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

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
    post(); // Says it listens. Browsers pause resize observers in frames that are off the screen.
    const observer = new ResizeObserver(post);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={frame} style={{ background: "var(--background)", color: "var(--foreground)" }}>
      {code !== undefined && (
        <div style={{ padding: 24 }}>
          <LiveProvider code={code} scope={scope} noInline={rendersItself(code)}>
            <LivePreview />
            <LiveError style={{ color: "var(--destructive)", fontSize: 13, whiteSpace: "pre-wrap" }} />
          </LiveProvider>
        </div>
      )}
    </div>
  );
}
