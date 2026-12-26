/**
 * First-party UI themes, bundled with the app. A theme overrides the semantic colour and
 * font tokens of design/tokens.css; src/theme.css maps those onto the shadcn variables, so
 * the wiki and the React shell both follow. Pure data: used by the build and the shell.
 */
export const THEME_TOKENS = [
  "bg",
  "surface",
  "surface-2",
  "ink",
  "muted",
  "line",
  "action",
  "action-ink",
  "accent-soft",
  "accent-soft-ink",
  "brand",
  "focus",
  "attention",
  "success",
  "danger",
] as const;

export type ThemeToken = (typeof THEME_TOKENS)[number];
export type ThemeTokens = Record<ThemeToken, string>;

export interface FirstPartyTheme {
  slug: string;
  name: string;
  description: string;
  light: ThemeTokens;
  dark: ThemeTokens;
  fonts?: { display: string; text: string };
}

const MONO_STACK = '"DM Mono",ui-monospace,monospace';
const SERIF_STACK = '"Iowan Old Style","Palatino Linotype",Palatino,Georgia,ui-serif,serif';

export const FIRST_PARTY_THEMES: FirstPartyTheme[] = [
  {
    slug: "nord",
    name: "Nord",
    description: "Cool blue-grey with frost accents.",
    light: {
      bg: "#eceff4",
      surface: "#f8f9fb",
      "surface-2": "#e5e9f0",
      ink: "#2e3440",
      muted: "#4c566a",
      line: "#d8dee9",
      action: "#4c6a92",
      "action-ink": "#ffffff",
      "accent-soft": "#dfe6ef",
      "accent-soft-ink": "#2e3440",
      brand: "#88c0d0",
      focus: "#5e81ac",
      attention: "#d08770",
      success: "#a3be8c",
      danger: "#bf616a",
    },
    dark: {
      bg: "#2e3440",
      surface: "#3b4252",
      "surface-2": "#272c36",
      ink: "#eceff4",
      muted: "#c0c8d6",
      line: "#434c5e",
      action: "#88c0d0",
      "action-ink": "#2e3440",
      "accent-soft": "#434c5e",
      "accent-soft-ink": "#e5e9f0",
      brand: "#81a1c1",
      focus: "#88c0d0",
      attention: "#ebcb8b",
      success: "#a3be8c",
      danger: "#bf616a",
    },
  },
  {
    slug: "solarized",
    name: "Solarized",
    description: "Ethan Schoonover's precision palette, warm by day and teal by night.",
    light: {
      bg: "#fdf6e3",
      surface: "#fffbf0",
      "surface-2": "#eee8d5",
      ink: "#073642",
      muted: "#4f6369",
      line: "#e4dcc5",
      action: "#1f6fa8",
      "action-ink": "#ffffff",
      "accent-soft": "#eee8d5",
      "accent-soft-ink": "#073642",
      brand: "#2aa198",
      focus: "#268bd2",
      attention: "#b58900",
      success: "#859900",
      danger: "#dc322f",
    },
    dark: {
      bg: "#002b36",
      surface: "#073642",
      "surface-2": "#00212b",
      ink: "#eee8d5",
      muted: "#93a1a1",
      line: "#0d4250",
      action: "#4aa3df",
      "action-ink": "#002b36",
      "accent-soft": "#0b3f4c",
      "accent-soft-ink": "#eee8d5",
      brand: "#2aa198",
      focus: "#268bd2",
      attention: "#b58900",
      success: "#859900",
      danger: "#dc322f",
    },
  },
  {
    slug: "mono",
    name: "Mono",
    description: "High-contrast black and white in a monospace face.",
    light: {
      bg: "#ffffff",
      surface: "#ffffff",
      "surface-2": "#f2f2f2",
      ink: "#000000",
      muted: "#4d4d4d",
      line: "#d0d0d0",
      action: "#000000",
      "action-ink": "#ffffff",
      "accent-soft": "#ebebeb",
      "accent-soft-ink": "#000000",
      brand: "#000000",
      focus: "#000000",
      attention: "#8a5a00",
      success: "#1d6b3a",
      danger: "#b00020",
    },
    dark: {
      bg: "#000000",
      surface: "#0d0d0d",
      "surface-2": "#1a1a1a",
      ink: "#ffffff",
      muted: "#b3b3b3",
      line: "#333333",
      action: "#ffffff",
      "action-ink": "#000000",
      "accent-soft": "#262626",
      "accent-soft-ink": "#ffffff",
      brand: "#ffffff",
      focus: "#ffffff",
      attention: "#ffb84d",
      success: "#5fd38d",
      danger: "#ff6b7d",
    },
    fonts: { display: MONO_STACK, text: MONO_STACK },
  },
  {
    slug: "sepia",
    name: "Sepia",
    description: "Warm paper and a serif face for long reading.",
    light: {
      bg: "#f4ecd8",
      surface: "#fbf5e6",
      "surface-2": "#ebe0c6",
      ink: "#3b2f20",
      muted: "#65543f",
      line: "#e0d2b2",
      action: "#7a4a1e",
      "action-ink": "#fff8ec",
      "accent-soft": "#efe2c4",
      "accent-soft-ink": "#4a3520",
      brand: "#b07d4f",
      focus: "#8a5a2b",
      attention: "#b7791f",
      success: "#4f7a3a",
      danger: "#a33b2b",
    },
    dark: {
      bg: "#1f1a14",
      surface: "#2a231b",
      "surface-2": "#17130e",
      ink: "#efe4cf",
      muted: "#b9a98f",
      line: "#3a3025",
      action: "#d9a76a",
      "action-ink": "#1f1a14",
      "accent-soft": "#3a2f22",
      "accent-soft-ink": "#f1dfbf",
      brand: "#c28d5a",
      focus: "#e0b27c",
      attention: "#e0b35e",
      success: "#8fbf75",
      danger: "#e58b75",
    },
    fonts: { display: SERIF_STACK, text: SERIF_STACK },
  },
];

const SYSTEM_STACK = '-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif';

/** TiddlyWiki's own colours, for its Snow White and Vanilla themes: its Vanilla palette, and Cupertino Dark. */
export const TIDDLYWIKI_PALETTE: FirstPartyTheme = {
  slug: "tiddlywiki",
  name: "TiddlyWiki",
  description: "TiddlyWiki's own colours.",
  light: {
    bg: "#f4f4f4",
    surface: "#ffffff",
    "surface-2": "#e8e8e8",
    ink: "#333333",
    muted: "#666666",
    line: "#d8d8d8",
    action: "#4a69c4",
    "action-ink": "#ffffff",
    "accent-soft": "#ecf2ff",
    "accent-soft-ink": "#33506f",
    brand: "#5778d8",
    focus: "#5778d8",
    attention: "#b99e2f",
    success: "#2f7d5b",
    danger: "#c0392b",
  },
  dark: {
    bg: "#323232",
    surface: "#282828",
    "surface-2": "#1e1e1e",
    ink: "#ffffff",
    muted: "#ababb0",
    line: "#4a4a4a",
    action: "#4da3ff",
    "action-ink": "#1c1c1c",
    "accent-soft": "#464646",
    "accent-soft-ink": "#ffffff",
    brand: "#0a84ff",
    focus: "#4da3ff",
    attention: "#ffd60a",
    success: "#32d74b",
    danger: "#ff6961",
  },
  fonts: { display: SYSTEM_STACK, text: SYSTEM_STACK },
};

/** Per-wiki config tiddler holding the selected theme slug; empty or missing means the default. */
export const THEME_CONFIG_TITLE = "$:/config/tiddly/theme";

export const isFirstPartyTheme = (slug: string): boolean =>
  [...FIRST_PARTY_THEMES, TIDDLYWIKI_PALETTE].some((theme) => theme.slug === slug);
