import { useEffect, useState } from "react";

export type GraphTheme = { note: string; tag: string; line: string; ink: string; background: string; font: string };

const TOKENS = { note: "--primary", tag: "--chart-3", ink: "--foreground", background: "--background" } as const;

export type Rgb = [number, number, number];

/** What WCAG asks of lines and marks that carry meaning. */
const MARK_CONTRAST = 3;

const luminance = (color: Rgb): number => {
  const [r, g, b] = color.map((channel) => {
    const part = channel / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contrast = (a: Rgb, b: Rgb): number => {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
};

/** `color` with just enough `ink` mixed in to stand out from the background, so marks stay light. */
export const mixToContrast = (color: Rgb, ink: Rgb, background: Rgb, wanted: number): Rgb => {
  for (let share = 0; share < 1; share += 0.02) {
    const mixed = color.map((channel, index) => Math.round(channel + (ink[index] - channel) * share)) as Rgb;
    if (contrast(mixed, background) >= wanted) return mixed;
  }
  return ink;
};

/** Any CSS colour as red, green and blue. Themes may use `oklch()`, which ECharts cannot parse. */
const toRgb = (context: CanvasRenderingContext2D, color: string): Rgb => {
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
};

/** The theme tokens as they are now, for the canvas, which cannot use CSS variables. */
export const readGraphTheme = (): GraphTheme => {
  const style = getComputedStyle(document.documentElement);
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const color = (token: string): Rgb => (context ? toRgb(context, style.getPropertyValue(token).trim()) : [0, 0, 0]);
  const [background, ink] = [color(TOKENS.background), color(TOKENS.ink)];
  const mark = (from: Rgb): string => `rgb(${mixToContrast(from, ink, background, MARK_CONTRAST).join(", ")})`;
  return {
    note: mark(color(TOKENS.note)),
    tag: mark(color(TOKENS.tag)),
    line: mark(background),
    ink: `rgb(${ink.join(", ")})`,
    background: `rgb(${background.join(", ")})`,
    font: style.getPropertyValue("--font-text").trim() || "sans-serif",
  };
};

/** Calls back when the light/dark mode or the theme's stylesheets change the tokens. */
export const watchGraphTheme = (onChange: (theme: GraphTheme) => void): (() => void) => {
  let last = JSON.stringify(readGraphTheme());
  const observer = new MutationObserver(() => {
    const theme = readGraphTheme();
    const next = JSON.stringify(theme);
    if (next === last) return;
    last = next;
    onChange(theme);
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  return () => observer.disconnect();
};

export const useGraphTheme = (): GraphTheme => {
  const [theme, setTheme] = useState(readGraphTheme);
  useEffect(() => watchGraphTheme(setTheme), []);
  return theme;
};
