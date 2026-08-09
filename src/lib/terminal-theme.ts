import type { ITheme } from "@xterm/xterm";

/** Mirrors src/theme.css color tokens so xterm.js matches the app chrome. */
const LIGHT_THEME: ITheme = {
  background: "#ffffff",
  foreground: "#1a1916",
  cursor: "#1f6f4f",
  cursorAccent: "#f7fff9",
  selectionBackground: "rgba(31, 111, 79, 0.3)",
  black: "#1a1916",
  red: "#b42318",
  green: "#1f6f4f",
  yellow: "#a09c92",
  blue: "#185a40",
  magenta: "#38362f",
  cyan: "#6a6760",
  white: "#f4f3ee",
  brightBlack: "#6a6760",
  brightRed: "#b42318",
  brightGreen: "#1f6f4f",
  brightYellow: "#a09c92",
  brightBlue: "#185a40",
  brightMagenta: "#38362f",
  brightCyan: "#8e8b84",
  brightWhite: "#ffffff",
};

const DARK_THEME: ITheme = {
  background: "#131316",
  foreground: "#f4f3f0",
  cursor: "#5ec896",
  cursorAccent: "#06150f",
  selectionBackground: "rgba(94, 200, 150, 0.45)",
  black: "#08080a",
  red: "#f97066",
  green: "#5ec896",
  yellow: "#8e8b84",
  blue: "#8fdcb4",
  magenta: "#d6d4ce",
  cyan: "#8e8b84",
  white: "#f4f3f0",
  brightBlack: "#5d5b56",
  brightRed: "#f97066",
  brightGreen: "#5ec896",
  brightYellow: "#8e8b84",
  brightBlue: "#8fdcb4",
  brightMagenta: "#d6d4ce",
  brightCyan: "#8e8b84",
  brightWhite: "#ffffff",
};

export const xtermThemeForMode = (isDark: boolean): ITheme =>
  isDark ? DARK_THEME : LIGHT_THEME;

export const TERMINAL_FONT_FAMILY =
  '"IBM Plex Mono", ui-monospace, Menlo, monospace';
