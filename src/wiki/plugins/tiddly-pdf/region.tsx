import { useRef, useState } from "react";
import type { NormRect } from "./pdf-core";
import { cropBox, type NormPoint, rectFromPoints, type TextRun, textInRect } from "./region-core";

const pointIn = (el: HTMLElement, e: { clientX: number; clientY: number }): NormPoint => {
  const box = el.getBoundingClientRect();
  return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
};

/** Overlay that turns a pointer drag on a page into a page-space box. */
export const RegionCapture = ({ onRegion }: { onRegion: (rect: NormRect) => void }) => {
  const start = useRef<NormPoint | null>(null);
  const [live, setLive] = useState<NormRect | null>(null);
  return (
    <div
      className="tiddly-pdf-region-capture"
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        start.current = pointIn(e.currentTarget, e);
      }}
      onPointerMove={(e) => {
        if (start.current) setLive(rectFromPoints(start.current, pointIn(e.currentTarget, e)));
      }}
      onPointerUp={(e) => {
        const from = start.current;
        start.current = null;
        setLive(null);
        const rect = from && rectFromPoints(from, pointIn(e.currentTarget, e));
        if (rect) onRegion(rect);
      }}
    >
      {live && (
        <div
          className="tiddly-pdf-region-live"
          style={{
            left: `${live.x * 100}%`,
            top: `${live.y * 100}%`,
            width: `${live.w * 100}%`,
            height: `${live.h * 100}%`,
          }}
        />
      )}
    </div>
  );
};

/** Text of the page's text-layer spans inside `rect`. */
export const regionText = (page: HTMLElement, rect: NormRect): string => {
  const box = page.getBoundingClientRect();
  const runs: TextRun[] = Array.from(page.querySelectorAll<HTMLElement>(".textLayer span")).map((span) => {
    const r = span.getBoundingClientRect();
    return {
      text: span.textContent ?? "",
      x: (r.left - box.left) / box.width,
      y: (r.top - box.top) / box.height,
      w: r.width / box.width,
      h: r.height / box.height,
    };
  });
  return textInRect(runs, rect);
};

/** PNG data URL of `rect` cropped from the page's rendered canvas, or "" if not rendered. */
export const regionSnapshot = (page: HTMLElement, rect: NormRect): string => {
  const canvas = page.querySelector("canvas");
  if (!canvas || !canvas.width) return "";
  const { sx, sy, sw, sh } = cropBox(rect, canvas.width, canvas.height);
  const out = document.createElement("canvas");
  out.width = sw;
  out.height = sh;
  out.getContext("2d")?.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return out.toDataURL("image/png");
};
