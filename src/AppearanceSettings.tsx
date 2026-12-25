import { useEffect, useId, useState } from "react";

import { Badge } from "./components/badge";
import { RadioGroup, RadioGroupItem } from "./components/radio-group";
import { pluginBootState, twGetTiddler, twPutTiddler } from "./lib/api";
import { applyUiTheme } from "./themes/apply";
import {
  BUNDLED_THEMES,
  readThemePack,
  STYLE_CONFIG_TITLE,
  TIDDLY_THEME,
  type ThemeManifest,
  tiddlySlug,
  tiddlyStyleTitle,
} from "./themes/contract";
import { FIRST_PARTY_THEMES, THEME_CONFIG_TITLE } from "./themes/first-party";
import UiZoomSettings from "./UiZoomSettings";
import { THEME_TIDDLER_TITLE } from "./wiki/theme-mode";

const LAYOUT_TITLE = "$:/layout";
/** RadioGroup values cannot be empty; this stands for TiddlyWiki's standard layout. */
const STANDARD_LAYOUT = "standard";

type Swatch = [string, string, string, string];

/* Background, surface, ink and action colours of each Tiddly style. The default palette is
 * read from the primitive tokens, which no theme overrides. */
const tiddlySwatches = new Map<string, Swatch>([
  [tiddlyStyleTitle("default"), ["var(--paper-100)", "var(--paper-50)", "var(--ink-900)", "var(--lav-700)"]],
  ...FIRST_PARTY_THEMES.map((theme): [string, Swatch] => [
    tiddlyStyleTitle(theme.slug),
    [theme.light.bg, theme.light.surface, theme.light.ink, theme.light.action],
  ]),
]);

const schemeLabel = (theme: ThemeManifest) =>
  theme.canToggleColorScheme ? "Light and dark" : theme.colorSchemes.includes("dark") ? "Dark only" : "Light only";

interface Selection {
  theme: string;
  style: string;
  layout: string;
}

const textOf = (title: string) =>
  twGetTiddler(title).then(
    (fields) => fields.text?.trim() ?? "",
    () => "",
  );

interface AppearanceSettingsProps {
  /** Called after a theme tiddler is saved, so the wiki can sync it. */
  onWikiChanged: () => void;
}

/** The bundled themes, with Tiddly first, then the installed ones, and the active theme's styles and layouts. */
const AppearanceSettings = ({ onWikiChanged }: AppearanceSettingsProps) => {
  const [themes, setThemes] = useState<ThemeManifest[]>(BUNDLED_THEMES);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      pluginBootState().then(
        (state) => state.approved,
        () => [],
      ),
      textOf(THEME_TIDDLER_TITLE),
      textOf(STYLE_CONFIG_TITLE),
      textOf(THEME_CONFIG_TITLE),
      textOf(LAYOUT_TITLE),
    ]).then(([approved, theme, style, legacy, layout]) => {
      if (cancelled) return;
      const installed = approved.flatMap((fields) => readThemePack(fields) ?? []);
      setThemes([...BUNDLED_THEMES, ...installed]);
      const active = theme || TIDDLY_THEME.title;
      const slug = tiddlySlug({ theme: active, style, legacy });
      setSelection({
        theme: active,
        style: style || (active === TIDDLY_THEME.title ? tiddlyStyleTitle(slug || "default") : ""),
        layout,
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const save = async (next: Selection, titles: [string, string][]) => {
    setSelection(next);
    setError(null);
    applyUiTheme(tiddlySlug({ theme: next.theme, style: next.style, legacy: "" }));
    try {
      for (const [title, text] of titles) await twPutTiddler(title, { title, text });
      onWikiChanged();
    } catch (err) {
      setError(String(err));
    }
  };

  const active = themes.find((theme) => theme.title === selection?.theme);

  const chooseTheme = (title: string) => {
    const theme = themes.find((candidate) => candidate.title === title);
    const style = theme?.styles[0]?.title ?? "";
    void save({ theme: title, style, layout: "" }, [
      [THEME_TIDDLER_TITLE, title],
      [STYLE_CONFIG_TITLE, style],
      [LAYOUT_TITLE, ""],
    ]);
  };

  const chooseStyle = (style: string) => {
    if (selection) void save({ ...selection, style }, [[STYLE_CONFIG_TITLE, style]]);
  };

  const chooseLayout = (value: string) => {
    const layout = value === STANDARD_LAYOUT ? "" : value;
    if (selection) void save({ ...selection, layout }, [[LAYOUT_TITLE, layout]]);
  };

  return (
    <div className="flex flex-col gap-6">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <UiZoomSettings />
      <OptionGroup
        label="Theme"
        value={selection?.theme ?? ""}
        disabled={selection === null}
        onValueChange={chooseTheme}
        options={themes.map((theme) => ({
          value: theme.title,
          name: theme.name,
          description: theme.description,
          badge: schemeLabel(theme),
        }))}
      />
      {active && active.styles.length > 0 && (
        <OptionGroup
          label="Style"
          value={selection?.style ?? ""}
          onValueChange={chooseStyle}
          options={active.styles.map((style) => ({
            value: style.title,
            name: style.caption,
            description: style.description,
            swatch: tiddlySwatches.get(style.title),
          }))}
        />
      )}
      {active && active.layouts.length > 0 && (
        <OptionGroup
          label="Layout"
          value={selection?.layout || STANDARD_LAYOUT}
          onValueChange={chooseLayout}
          options={[
            {
              value: STANDARD_LAYOUT,
              name: "Standard",
              description: "TiddlyWiki's own page layout.",
            },
            ...active.layouts.map((layout) => ({
              value: layout.title,
              name: layout.name,
              description: layout.description,
            })),
          ]}
        />
      )}
    </div>
  );
};

interface Option {
  value: string;
  name: string;
  description: string;
  badge?: string;
  swatch?: Swatch;
}

interface OptionGroupProps {
  label: string;
  value: string;
  disabled?: boolean;
  onValueChange: (value: string) => void;
  options: Option[];
}

const OptionGroup = ({ label, value, disabled, onValueChange, options }: OptionGroupProps) => {
  const id = useId();
  return (
    <section className="flex flex-col gap-3">
      <h3 id={id} className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </h3>
      <RadioGroup
        aria-labelledby={id}
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        className="grid-cols-1 gap-2 sm:grid-cols-2"
      >
        {options.map((option) => (
          <OptionItem key={option.value} option={option} />
        ))}
      </RadioGroup>
    </section>
  );
};

const OptionItem = ({ option }: { option: Option }) => {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent/40"
    >
      <RadioGroupItem id={id} value={option.value} className="mt-0.5 border-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">{option.name}</span>
            {option.badge && <Badge variant="secondary">{option.badge}</Badge>}
          </div>
          <p className="text-xs text-muted-foreground">{option.description}</p>
        </div>
        {option.swatch && <SwatchPreview swatch={option.swatch} />}
      </div>
    </label>
  );
};

const SwatchPreview = ({ swatch: [bg, surface, ink, action] }: { swatch: Swatch }) => (
  <div
    aria-hidden="true"
    className="flex h-8 items-center gap-1.5 rounded-md border border-border px-2"
    style={{ background: bg }}
  >
    <span className="h-4 flex-1 rounded-sm" style={{ background: surface }} />
    <span className="size-3 rounded-full" style={{ background: ink }} />
    <span className="size-3 rounded-full" style={{ background: action }} />
  </div>
);

export default AppearanceSettings;
