/**
 * The Tiddly theme contract. A theme is a TiddlyWiki plugin with `plugin-type: theme`.
 * Inside the pack it may offer:
 * - styles: tiddlers tagged `$:/tags/Tiddly/ThemeStyle` (caption, description, CSS text);
 *   the selected one is applied on top of the theme;
 * - layouts: TiddlyWiki's own `$:/tags/Layout` tiddlers, selected through `$:/layout`.
 * The pack's `tiddly-color-schemes` field lists `light`, `dark` or both. The app shows its
 * light/dark toggle only for a theme that supports both. web/docs documents this contract.
 */
import { TIDDLY_THEME_TITLE } from "../wiki/theme-mode";
import { FIRST_PARTY_THEMES, TIDDLYWIKI_PALETTE } from "./first-party";

export const STYLE_TAG = "$:/tags/Tiddly/ThemeStyle";
export const LAYOUT_TAG = "$:/tags/Layout";
export const COLOR_SCHEMES_FIELD = "tiddly-color-schemes";
/** On the pack or on a style: background, surface, text and accent colours, for the preview in Settings. */
export const PREVIEW_FIELD = "tiddly-preview";
/** The selected style's title; the selected theme is TiddlyWiki's own `$:/theme`. */
export const STYLE_CONFIG_TITLE = "$:/config/tiddly/theme-style";
/** TiddlyWiki's own themes, which share its own colours. */
const TIDDLYWIKI_THEME_PREFIX = "$:/themes/tiddlywiki/";
/** Written by the wiki's theme startup: `light`, `dark` or `both`, from the active theme. */
export const COLOR_SCHEME_TITLE = "$:/temp/tiddly/color-scheme";

export type ColorScheme = "light" | "dark";

export interface PreviewColors {
  bg: string;
  surface: string;
  ink: string;
  action: string;
}

export interface ThemeStyle {
  title: string;
  caption: string;
  description: string;
  preview?: PreviewColors;
}

export interface ThemeLayout {
  title: string;
  name: string;
  description: string;
}

export interface ThemeManifest {
  title: string;
  name: string;
  description: string;
  styles: ThemeStyle[];
  layouts: ThemeLayout[];
  colorSchemes: ColorScheme[];
  canToggleColorScheme: boolean;
  preview?: PreviewColors;
}

type Fields = Record<string, string | undefined>;

/** Splits a TiddlyWiki title list: `a [[b c]] d` → `a`, `b c`, `d`. */
export const parseTwList = (value: string | undefined): string[] =>
  [...(value ?? "").matchAll(/\[\[([^\]]+)\]\]|(\S+)/g)].map((match) => match[1] ?? match[2] ?? "");

const lastSegment = (title: string) => title.split("/").pop() || title;

const innerTiddlers = (text: string | undefined): Fields[] => {
  try {
    const tiddlers = JSON.parse(text ?? "").tiddlers as Record<string, Fields> | undefined;
    return Object.entries(tiddlers ?? {}).map(([title, fields]) => ({
      ...fields,
      title,
    }));
  } catch {
    return [];
  }
};

const colorSchemes = (value: string | undefined): ColorScheme[] => {
  const schemes = (["light", "dark"] as const).filter((scheme) => parseTwList(value).includes(scheme));
  return schemes.length > 0 ? schemes : ["light"];
};

/** Hex colours only: a theme is untrusted, and a CSS value such as url() would load a file. */
const previewColors = (value: string | undefined): PreviewColors | undefined => {
  const colors = (value ?? "").trim().split(/\s+/);
  if (colors.length !== 4 || !colors.every((color) => /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color))) return undefined;
  const [bg, surface, ink, action] = colors as [string, string, string, string];
  return { bg, surface, ink, action };
};

const manifest = (
  title: string,
  name: string,
  description: string,
  styles: ThemeStyle[],
  layouts: ThemeLayout[],
  schemes: ColorScheme[],
): ThemeManifest => ({
  title,
  name,
  description,
  styles,
  layouts,
  colorSchemes: schemes,
  canToggleColorScheme: schemes.length === 2,
});

/** What a theme pack offers, or null when the fields are not a theme plugin. */
export const readThemePack = (fields: Fields): ThemeManifest | null => {
  if (fields["plugin-type"] !== "theme") return null;
  const title = fields.title ?? "";
  const preview = previewColors(fields[PREVIEW_FIELD]);
  const tagged = (tag: string) => innerTiddlers(fields.text).filter((inner) => parseTwList(inner.tags).includes(tag));
  const theme = manifest(
    title,
    fields.name || lastSegment(title),
    fields.description ?? "",
    tagged(STYLE_TAG).map((inner) => ({
      title: inner.title ?? "",
      caption: inner.caption || lastSegment(inner.title ?? ""),
      description: inner.description ?? "",
      preview: previewColors(inner[PREVIEW_FIELD]) ?? preview,
    })),
    tagged(LAYOUT_TAG).map((inner) => ({
      title: inner.title ?? "",
      name: inner.name || inner.caption || lastSegment(inner.title ?? ""),
      description: inner.description ?? "",
    })),
    colorSchemes(fields[COLOR_SCHEMES_FIELD]),
  );
  return { ...theme, preview };
};

export const tiddlyStyleTitle = (slug: string): string => `${TIDDLY_THEME_TITLE}/styles/${slug}`;

/**
 * The first-party palette slug to apply, or "" for the default palette. Palettes belong to
 * the Tiddly theme; TiddlyWiki's own themes have theirs. A wiki saved before styles existed keeps its old slug in `legacy`.
 */
export const tiddlySlug = ({
  theme,
  style,
  legacy,
}: {
  theme: string | undefined;
  style: string | undefined;
  legacy: string | undefined;
}): string => {
  if (theme?.trim().startsWith(TIDDLYWIKI_THEME_PREFIX)) return TIDDLYWIKI_PALETTE.slug;
  if (theme?.trim() && theme.trim() !== TIDDLY_THEME_TITLE) return "";
  const selected = style?.trim() ?? "";
  if (!selected) return legacy?.trim() ?? "";
  const prefix = tiddlyStyleTitle("");
  if (!selected.startsWith(prefix)) return "";
  const slug = selected.slice(prefix.length);
  return slug === "default" ? "" : slug;
};

/** The built-in Tiddly theme: the default palette plus each first-party palette as a style. */
export const TIDDLY_THEME: ThemeManifest = manifest(
  TIDDLY_THEME_TITLE,
  "Tiddly",
  "The built-in Tiddly theme.",
  [
    {
      title: tiddlyStyleTitle("default"),
      caption: "Tiddly",
      description: "Warm paper with lavender accents.",
    },
    ...FIRST_PARTY_THEMES.map((theme) => ({
      title: tiddlyStyleTitle(theme.slug),
      caption: theme.name,
      description: theme.description,
    })),
  ],
  [],
  ["light", "dark"],
);

/** TiddlyWiki's own themes, bundled in the wiki. */
export const tiddlyWikiThemeTitle = (slug: string): string => `${TIDDLYWIKI_THEME_PREFIX}${slug}`;

const tiddlyWikiTheme = (slug: string, name: string, description: string) =>
  manifest(tiddlyWikiThemeTitle(slug), name, description, [], [], ["light", "dark"]);

export const BUNDLED_THEMES: ThemeManifest[] = [
  TIDDLY_THEME,
  tiddlyWikiTheme("snowwhite", "Snow White", "TiddlyWiki's default look: Vanilla with shadows."),
  tiddlyWikiTheme("vanilla", "Vanilla", "TiddlyWiki's plain look, with flat notes."),
];
