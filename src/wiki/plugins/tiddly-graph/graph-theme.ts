export type GraphTheme = { note: string; tag: string; line: string; ink: string; background: string; font: string };

const TOKENS = { note: "--primary", tag: "--chart-3", ink: "--foreground", background: "--background" } as const;

/** Any CSS colour as `rgba()`, which is what ECharts can parse. Themes may use `oklch()` or `rgb(r g b / a)`. */
const toRgba = (context: CanvasRenderingContext2D, color: string, alpha = 1): string => {
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${((a / 255) * alpha).toFixed(3)})`;
};

/** The theme tokens as they are now, for the canvas, which cannot use CSS variables. */
export const readGraphTheme = (): GraphTheme => {
  const style = getComputedStyle(document.documentElement);
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const color = (token: string, alpha?: number): string => {
    const value = style.getPropertyValue(token).trim();
    return context && value ? toRgba(context, value, alpha) : value;
  };
  return {
    note: color(TOKENS.note),
    tag: color(TOKENS.tag),
    ink: color(TOKENS.ink),
    line: color(TOKENS.ink, 0.24),
    background: color(TOKENS.background),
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
