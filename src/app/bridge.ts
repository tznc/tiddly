import { WebviewWindow } from "@tauri-apps/api/webviewWindow";

import { tauriInvoke } from "../tauri-invoke";

export interface WikiSummary {
  id: string;
  displayName: string;
  rootPath: string;
  platform: "desktop" | "mobile";
}

export interface StartupState {
  platform: "desktop" | "mobile";
  onboarding: boolean;
  currentWiki: WikiSummary | null;
  recentWikis: WikiSummary[];
  mobileWikis: WikiSummary[];
}

export function getStartupState() {
  return tauriInvoke<StartupState>("get_startup_state");
}

export function openDesktopWiki() {
  return tauriInvoke<StartupState>("open_desktop_wiki");
}

export function openRecentWiki(id: string) {
  return tauriInvoke<StartupState>("open_recent_wiki", { id });
}

export function listMobileWikis() {
  return tauriInvoke<WikiSummary[]>("list_mobile_wikis");
}

export function createMobileWiki(name: string) {
  return tauriInvoke<StartupState>("create_mobile_wiki", { name });
}

export function switchWiki(id: string) {
  return tauriInvoke<StartupState>("switch_wiki", { id });
}

export function listenToAppStateChanged(
  onState: (state: StartupState) => void,
) {
  return WebviewWindow.getCurrent().listen<StartupState>("app-state-changed", (event) => {
    onState(event.payload);
  });
}

/** macOS: payload from Go → Recent… (native menu). */
export function listenToOpenRecentWikisPicker(
  onWikis: (wikis: WikiSummary[]) => void,
) {
  return WebviewWindow.getCurrent().listen<WikiSummary[]>("open-recent-wikis", (event) => {
    onWikis(event.payload);
  });
}
