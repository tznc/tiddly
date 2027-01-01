import { COLOR_SCHEME_TITLE } from "./themes/contract";
import { wikiIframe } from "./wiki/plugins/lib/messages";
import { applyThemeModeClass, isDarkFor, saveThemePreference, type ThemePreference } from "./wiki/theme-mode";

type WikiWindow = Window & { $tw?: { wiki?: { getTiddlerText: (title: string) => string | undefined } } };

/** Saves light, dark or system, and shows it in the app and the open wiki. */
export const chooseThemeMode = (preference: ThemePreference): void => {
  const frame = wikiIframe();
  // A theme with a single color scheme has no light and dark mode.
  const scheme = (frame?.contentWindow as WikiWindow | null | undefined)?.$tw?.wiki?.getTiddlerText(COLOR_SCHEME_TITLE);
  if (scheme && scheme !== "both") return;
  saveThemePreference(preference);
  const isDark = isDarkFor(preference);
  applyThemeModeClass(isDark);
  if (frame?.contentDocument) applyThemeModeClass(isDark, frame.contentDocument);
  frame?.contentWindow?.postMessage({ type: "tiddly:theme-mode", isDark }, "*");
};
