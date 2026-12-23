import { listen } from "@tauri-apps/api/event";
import { useEffect, useId, useRef, useState } from "react";

import { Slider } from "./components/slider";
import { setUiZoom, uiZoom } from "./lib/api";

const modifier = navigator.platform.startsWith("Mac") ? "Cmd" : "Ctrl";

/** The app's zoom on this computer. Hidden on the web and on phones, which zoom by themselves. */
const UiZoomSettings = () => {
  const id = useId();
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The value under the pointer during a drag, else null. */
  const dragged = useRef<number | null>(null);

  useEffect(() => {
    // The web core has no `ui_zoom` command, so it rejects.
    uiZoom().then(setPercent, () => {});
    const unlisten = listen<number>("ui-zoom-changed", (event) => setPercent(event.payload));
    return () => {
      void unlisten.then((off) => off());
    };
  }, []);

  if (percent === null) return null;

  const save = (next: number) => {
    setError(null);
    setUiZoom(next).catch((err) => setError(String(err)));
  };

  const change = ([next]: number[]) => {
    setPercent(next);
    if (dragged.current === null) save(next);
    else dragged.current = next;
  };

  // A drag applies on release: zooming under the pointer would move the slider away from it.
  // Radix's onValueCommit drops a release that comes before the last move has rendered.
  const release = () => {
    if (dragged.current !== null) save(dragged.current);
    dragged.current = null;
  };

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
        <h3 id={id} className="uppercase tracking-wide">
          UI zoom
        </h3>
        <span className="tabular-nums">{percent}%</span>
      </div>
      <Slider
        aria-labelledby={id}
        aria-valuetext={`${percent}%`}
        min={50}
        max={200}
        step={5}
        value={[percent]}
        onValueChange={change}
        onPointerDown={() => {
          dragged.current = percent;
        }}
        onPointerUp={release}
        onPointerCancel={release}
      />
      <p className="text-xs text-muted-foreground">
        {modifier}+Plus and {modifier}+Minus zoom in and out anywhere in the app.
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
};

export default UiZoomSettings;
