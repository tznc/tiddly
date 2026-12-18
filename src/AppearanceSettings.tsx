import { useEffect, useId, useState } from "react";

import { RadioGroup, RadioGroupItem } from "./components/radio-group";
import { twGetTiddler, twPutTiddler } from "./lib/api";
import { applyUiTheme } from "./themes/apply";
import { FIRST_PARTY_THEMES, THEME_CONFIG_TITLE } from "./themes/first-party";

const DEFAULT_THEME = "default";

interface ThemeOption {
  slug: string;
  name: string;
  description: string;
  /** Background, surface, ink and action colours for the preview swatch. */
  swatch: [string, string, string, string];
}

/* The default palette is read from the primitive tokens, which no theme overrides. */
const themeOptions: ThemeOption[] = [
  {
    slug: DEFAULT_THEME,
    name: "Default",
    description: "Warm paper with lavender accents.",
    swatch: [
      "var(--paper-100)",
      "var(--paper-50)",
      "var(--ink-900)",
      "var(--lav-700)",
    ],
  },
  ...FIRST_PARTY_THEMES.map((theme) => ({
    slug: theme.slug,
    name: theme.name,
    description: theme.description,
    swatch: [
      theme.light.bg,
      theme.light.surface,
      theme.light.ink,
      theme.light.action,
    ] as ThemeOption["swatch"],
  })),
];

interface AppearanceSettingsProps {
  /** Called after the theme tiddler is saved, so the wiki can sync it. */
  onWikiChanged: () => void;
}

const AppearanceSettings = ({ onWikiChanged }: AppearanceSettingsProps) => {
  const [theme, setTheme] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    twGetTiddler(THEME_CONFIG_TITLE)
      .then((fields) => setTheme(fields.text?.trim() || DEFAULT_THEME))
      .catch(() => setTheme(DEFAULT_THEME));
  }, []);

  const choose = async (slug: string) => {
    setTheme(slug);
    setError(null);
    applyUiTheme(slug);
    try {
      await twPutTiddler(THEME_CONFIG_TITLE, {
        title: THEME_CONFIG_TITLE,
        text: slug,
      });
      onWikiChanged();
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Theme
      </h3>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <RadioGroup
        value={theme ?? ""}
        onValueChange={choose}
        disabled={theme === null}
        className="grid-cols-1 gap-2 sm:grid-cols-2"
      >
        {themeOptions.map((option) => (
          <ThemeOptionItem key={option.slug} option={option} />
        ))}
      </RadioGroup>
    </section>
  );
};

const ThemeOptionItem = ({ option }: { option: ThemeOption }) => {
  const id = useId();
  const [bg, surface, ink, action] = option.swatch;
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent/40"
    >
      <RadioGroupItem
        id={id}
        value={option.slug}
        className="mt-0.5 border-muted-foreground"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div>
          <span className="text-sm font-medium">{option.name}</span>
          <p className="text-xs text-muted-foreground">{option.description}</p>
        </div>
        <div
          aria-hidden="true"
          className="flex h-8 items-center gap-1.5 rounded-md border border-border px-2"
          style={{ background: bg }}
        >
          <span
            className="h-4 flex-1 rounded-sm"
            style={{ background: surface }}
          />
          <span className="size-3 rounded-full" style={{ background: ink }} />
          <span
            className="size-3 rounded-full"
            style={{ background: action }}
          />
        </div>
      </div>
    </label>
  );
};

export default AppearanceSettings;
