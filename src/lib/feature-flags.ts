import pkg from "../../package.json";
import { pluginTitle } from "../wiki/plugins/registry";

/**
 * Feature previews. `featureFlags` in package.json sets each one's default for
 * release builds; dev builds turn every preview on. A user can override the
 * default from Settings > Feature preview; the override is kept per device in
 * localStorage.
 */
export const PREVIEW_FEATURES = [
  {
    id: "ai",
    name: "AI Agents",
    description: "AI actions on tiddlers, and the agent board when Boards is on too.",
    plugins: ["tiddly-ai"],
  },
  {
    id: "kanban",
    name: "Boards",
    description: "Kanban boards that organize your notes in columns.",
    plugins: ["tiddly-board"],
  },
  {
    id: "tree",
    name: "Trees",
    description: "Tree view of tiddler hierarchies.",
    plugins: ["tiddly-tree"],
  },
  {
    id: "org",
    name: "Org-mode",
    description: "Org-style task states, priorities and repeating dates.",
    plugins: ["tiddly-org"],
  },
  {
    id: "collab",
    name: "Collaboration",
    description: "Share button, presence and editing notices.",
    // Not a plugin pack: the collab widgets read this disabled title themselves.
    plugins: ["tiddly-collab"],
  },
  {
    id: "cite",
    name: "Citations",
    description: "Pandoc citations from BibTeX, CSL-JSON and Zotero.",
    plugins: ["tiddly-cite"],
  },
  {
    id: "canvas",
    name: "Canvas",
    description: "Canvas of tiddlers beside the story river.",
    plugins: ["tiddly-canvas"],
  },
  {
    id: "srs",
    name: "Flashcards",
    description: "Spaced-repetition review and cloze cards.",
    plugins: ["tiddly-srs"],
  },
  {
    id: "workshop",
    name: "Plugin workshop",
    description: "Write, preview and debug your own plugins in JSX.",
    plugins: ["tiddly-workshop"],
  },
  {
    id: "workflows",
    name: "Workflows",
    description: "Scheduled and on-save workflows.",
    plugins: ["tiddly-workflows"],
  },
  {
    id: "browser",
    name: "Web browser",
    description: "Open web pages beside your notes, and quote, link or clip them.",
    plugins: ["tiddly-browser"],
  },
] as const satisfies readonly {
  id: string;
  name: string;
  description: string;
  plugins: readonly string[];
}[];

export type PreviewFeatureId = (typeof PREVIEW_FEATURES)[number]["id"];

export interface FlagEnv {
  dev: boolean;
}

/** Dev builds, and builds made with VITE_FEATURE_PREVIEWS=on (the e2e suite), turn every preview on. */
export const flagEnvFrom = (env: Record<string, unknown>): FlagEnv => ({
  dev: Boolean(env.DEV) || env.VITE_FEATURE_PREVIEWS === "on",
});

const buildEnv = flagEnvFrom(import.meta.env ?? {});

const storageKey = (id: PreviewFeatureId) => `tiddly.featurePreview.${id}`;

const packageFlags = (pkg as { featureFlags?: Record<string, unknown> }).featureFlags ?? {};

export const featureDefault = (id: PreviewFeatureId, env: FlagEnv = buildEnv): boolean =>
  env.dev || packageFlags[id] === true;

/** Where the "ai" preview kept its override while its id was "boards". */
const OLD_AI_KEY = "tiddly.featurePreview.boards";

/** Previews that stay off in the web app: its core has no `cite_*` commands. */
const DESKTOP_ONLY: readonly PreviewFeatureId[] = ["cite"];

export const isFeatureAvailable = (id: PreviewFeatureId): boolean =>
  (import.meta.env ?? {}).MODE !== "web" || !DESKTOP_ONLY.includes(id);

const featureOverride = (id: PreviewFeatureId): boolean | null => {
  try {
    const value = localStorage.getItem(storageKey(id)) ?? (id === "ai" ? localStorage.getItem(OLD_AI_KEY) : null);
    return value === "true" ? true : value === "false" ? false : null;
  } catch {
    return null;
  }
};

/** "Agent board" used to include its columns. Whoever turned it on keeps them until they choose. */
const inheritsOn = (id: PreviewFeatureId) => id === "kanban" && featureOverride("ai") === true;

export const isFeatureEnabled = (id: PreviewFeatureId, env: FlagEnv = buildEnv): boolean =>
  isFeatureAvailable(id) && (featureOverride(id) ?? (inheritsOn(id) || featureDefault(id, env)));

export const setFeatureEnabled = (id: PreviewFeatureId, enabled: boolean): void =>
  localStorage.setItem(storageKey(id), String(enabled));

/** Plugin titles to keep off at boot because their preview is off. */
export const previewDisabledPlugins = (env: FlagEnv = buildEnv): string[] =>
  PREVIEW_FEATURES.filter((feature) => !isFeatureEnabled(feature.id, env)).flatMap((feature) =>
    feature.plugins.map(pluginTitle),
  );
