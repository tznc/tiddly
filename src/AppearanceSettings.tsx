import { useEffect, useId, useState } from "react";

import { Badge } from "./components/badge";
import { RadioGroup, RadioGroupItem } from "./components/radio-group";
import { chooseThemeMode } from "./choose-theme-mode";
import { pluginBootState, twGetTiddler, twPutTiddler } from "./lib/api";
import { applyUiTheme } from "./themes/apply";
import {
  BUNDLED_THEMES,
  type PreviewColors,
  readThemePack,
  STYLE_CONFIG_TITLE,
  TIDDLY_THEME,
  type ThemeManifest,
  tiddlySlug,
  tiddlyStyleTitle,
  tiddlyWikiThemeTitle,
} from "./themes/contract";
import { FIRST_PARTY_THEMES, type FirstPartyTheme, THEME_CONFIG_TITLE, TIDDLYWIKI_PALETTE } from "./themes/first-party";
import UiZoomSettings from "./UiZoomSettings";
import { FOCUSED_TITLE, INSIDE_TITLE, OUTSIDE_TITLE, styleOf, type ViewStyle } from "./wiki/plugins/lib/note-view";
import { readThemePreference, type ThemePreference, THEME_TIDDLER_TITLE } from "./wiki/theme-mode";

const LAYOUT_TITLE = "$:/layout";
const VIEW_TITLE = "$:/view";

const MODES: Option[] = [
  { value: "light", name: "Light", description: "Always light." },
  { value: "dark", name: "Dark", description: "Always dark." },
  { value: "system", name: "System", description: "Changes with your device." },
];

const VIEW_STYLES: Option[] = [
  { value: "top", name: "Top", description: "The note you open goes to the top." },
  { value: "bottom", name: "Bottom", description: "A new note opens at the bottom, and the page scrolls to it." },
  { value: "focused", name: "Focused", description: "One note shows at a time. The others stay open." },
];
/** RadioGroup values cannot be empty; this stands for TiddlyWiki's standard layout. */
const STANDARD_LAYOUT = "standard";

interface Swatch extends PreviewColors {
  shadow?: boolean;
}

const lightSwatch = ({ light: { bg, surface, ink, action } }: FirstPartyTheme): Swatch => ({
  bg,
  surface,
  ink,
  action,
});

/* The light colours of each bundled look, by its option value. The default palette is read from the
 * primitive tokens, which no theme overrides. */
const swatches = new Map<string, Swatch>([
  [
    tiddlyStyleTitle("default"),
    { bg: "var(--paper-100)", surface: "var(--paper-50)", ink: "var(--ink-900)", action: "var(--lav-700)" },
  ],
  ...FIRST_PARTY_THEMES.map((theme): [string, Swatch] => [tiddlyStyleTitle(theme.slug), lightSwatch(theme)]),
  [tiddlyWikiThemeTitle("snowwhite"), { ...lightSwatch(TIDDLYWIKI_PALETTE), shadow: true }],
  [tiddlyWikiThemeTitle("vanilla"), lightSwatch(TIDDLYWIKI_PALETTE)],
]);

/** A look the user can pick: a theme, or one of its styles. The Tiddly theme always has a style. */
interface Look extends Option {
  theme: string;
  style: string;
}

const looksOf = (theme: ThemeManifest): Look[] => {
  const builtIn = theme.title === TIDDLY_THEME.title;
  const badge = theme.canToggleColorScheme
    ? undefined
    : theme.colorSchemes.includes("dark")
      ? "Dark only"
      : "Light only";
  const look = (value: string, style: string, name: string, description: string, preview?: PreviewColors): Look => ({
    value,
    theme: theme.title,
    style,
    name,
    description,
    badge,
    swatch: swatches.get(value) ?? preview,
  });
  return [
    ...(builtIn ? [] : [look(theme.title, "", theme.name, theme.description, theme.preview)]),
    ...theme.styles.map((style) =>
      look(
        style.title,
        style.title,
        builtIn ? style.caption : `${theme.name}: ${style.caption}`,
        style.description,
        style.preview,
      ),
    ),
  ];
};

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

/** Saves run one at a time, so that the end of an earlier choice cannot undo a later one. */
let lastSave = Promise.resolve();

interface AppearanceSettingsProps {
  /** Called after a theme tiddler is saved, so the wiki can sync it. */
  onWikiChanged: () => void;
}

/** One list of looks, the bundled ones first, then the installed themes; and the active theme's layouts. */
const AppearanceSettings = ({ onWikiChanged }: AppearanceSettingsProps) => {
  const [themes, setThemes] = useState<ThemeManifest[]>(BUNDLED_THEMES);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState(readThemePreference);
  const [notes, setNotes] = useState<{ style: ViewStyle; zoomin: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([textOf(INSIDE_TITLE), textOf(OUTSIDE_TITLE), textOf(FOCUSED_TITLE), textOf(VIEW_TITLE)]).then(
      ([inside, outside, focused, view]) => {
        if (cancelled) return;
        // TiddlyWiki's zoomin view shows one note too.
        const zoomin = view === "zoomin";
        setNotes({ style: zoomin ? "focused" : styleOf(inside || "top", outside || "top", focused), zoomin });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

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
        style: active === TIDDLY_THEME.title ? tiddlyStyleTitle(slug || "default") : style,
        layout,
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const save = (next: Selection, titles: [string, string][]) => {
    setSelection(next);
    setError(null);
    applyUiTheme(tiddlySlug({ theme: next.theme, style: next.style, legacy: "" }));
    lastSave = lastSave.then(async () => {
      try {
        for (const [title, text] of titles) await twPutTiddler(title, { title, text });
        onWikiChanged();
      } catch (err) {
        setError(String(err));
      }
    });
  };

  const chooseViewStyle = (value: string) => {
    const style = value as ViewStyle;
    const placement = style === "bottom" ? "bottom" : "top";
    setNotes({ style, zoomin: false });
    setError(null);
    const titles: [string, string][] = [
      [INSIDE_TITLE, placement],
      [OUTSIDE_TITLE, placement],
      [FOCUSED_TITLE, style === "focused" ? "yes" : "no"],
      ...(notes?.zoomin ? [[VIEW_TITLE, "classic"] as [string, string]] : []),
    ];
    lastSave = lastSave.then(async () => {
      try {
        for (const [title, text] of titles) await twPutTiddler(title, { title, text });
        onWikiChanged();
      } catch (err) {
        setError(String(err));
      }
    });
  };

  const chooseMode = (value: string) => {
    const preference = value as ThemePreference;
    setMode(preference);
    chooseThemeMode(preference);
  };

  const active = themes.find((theme) => theme.title === selection?.theme);

  const looks = themes.flatMap(looksOf);
  const activeLooks = looks.filter((look) => look.theme === selection?.theme);
  // A style that the active theme does not have changes nothing, so the theme itself is the look.
  const activeLook = activeLooks.find((look) => look.style === selection?.style) ?? activeLooks[0];

  const chooseLook = (value: string) => {
    const look = looks.find((candidate) => candidate.value === value);
    if (!look || !selection) return;
    const { theme, style } = look;
    if (theme === selection.theme) {
      save({ ...selection, style }, [[STYLE_CONFIG_TITLE, style]]);
      return;
    }
    save({ theme, style, layout: "" }, [
      [THEME_TIDDLER_TITLE, theme],
      [STYLE_CONFIG_TITLE, style],
      [LAYOUT_TITLE, ""],
    ]);
  };

  const chooseLayout = (value: string) => {
    const layout = value === STANDARD_LAYOUT ? "" : value;
    if (selection) save({ ...selection, layout }, [[LAYOUT_TITLE, layout]]);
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
        label="Mode"
        value={mode}
        disabled={active?.canToggleColorScheme === false}
        onValueChange={chooseMode}
        options={MODES}
      />
      {active?.canToggleColorScheme === false && (
        <p className="text-xs text-muted-foreground">
          {active.name} is a {active.colorSchemes.includes("dark") ? "dark" : "light"} theme, so the mode does not
          apply.
        </p>
      )}
      <OptionGroup
        label="Notes"
        value={notes && notes.style !== "custom" ? notes.style : ""}
        disabled={notes === null}
        onValueChange={chooseViewStyle}
        options={VIEW_STYLES}
      />
      {notes?.style === "custom" && (
        <p className="text-xs text-muted-foreground">
          Where notes open is set in TiddlyWiki's settings. Choose an option to replace it.
        </p>
      )}
      <OptionGroup
        label="Style"
        value={activeLook?.value ?? ""}
        disabled={selection === null}
        onValueChange={chooseLook}
        options={looks}
      />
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

const SwatchPreview = ({ swatch: { bg, surface, ink, action, shadow } }: { swatch: Swatch }) => (
  <div
    aria-hidden="true"
    data-swatch=""
    className="flex h-8 items-center gap-1.5 rounded-md border border-border px-2"
    style={{ background: bg }}
  >
    <span
      className="h-4 flex-1 rounded-sm"
      style={{ background: surface, boxShadow: shadow ? "1px 1px 5px rgb(0 0 0 / 0.3)" : undefined }}
    />
    <span className="size-3 rounded-full" style={{ background: ink }} />
    <span className="size-3 rounded-full" style={{ background: action }} />
  </div>
);

export default AppearanceSettings;
