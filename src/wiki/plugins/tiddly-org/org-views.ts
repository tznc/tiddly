/** The palette's way to the Agenda and the task board, which are two views of one Calendar tab. */
import { useEffect, useRef, useState } from "react";

import type { PaletteCommand } from "../tiddly-cmdk/commands";

declare const $tw: {
  hooks: {
    invokeHook(name: string, event: { navigateTo: string }): { navigateTo: string };
  };
};

type Mode = "agenda" | "board";

const AGENDA_TITLE = "$:/plugins/tiddly-app-org/ui/CalendarAgenda";
const MODE_EVENT = "tiddly-org:view-requested";

/** The view a command asked for, until the Agenda tab shows it. */
let requested: Mode | null = null;

/** The Agenda tab's view: the one a command asked for, also while the tab is already open. `ref` goes on the tab. */
export const useOrgViewMode = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>(requested ?? "agenda");
  useEffect(() => {
    const take = () => {
      // Calendar takes a hidden tab off the page but leaves it mounted.
      if (!requested || !ref.current?.isConnected) return;
      setMode(requested);
      requested = null;
    };
    take();
    window.addEventListener(MODE_EVENT, take);
    return () => window.removeEventListener(MODE_EVENT, take);
  }, []);
  return [mode, setMode, ref] as const;
};

const open = (mode: Mode): void => {
  requested = mode;
  window.dispatchEvent(new Event(MODE_EVENT));
  // Calendar's hook turns a link to one of its views into the Calendar page on that tab.
  const { navigateTo } = $tw.hooks.invokeHook("th-navigating", {
    navigateTo: AGENDA_TITLE,
  });
  // As the sidebar opens a page.
  window.dispatchEvent(
    new CustomEvent("tiddly-shell:navigate-open-solo", {
      detail: { title: navigateTo },
    }),
  );
};

export const openAgenda = () => open("agenda");

export const orgViewCommands: PaletteCommand[] = [
  {
    id: "org-open-agenda",
    label: "Open agenda",
    keywords: "org tasks due date",
    scope: "app",
    run: () => open("agenda"),
  },
  {
    id: "org-open-board",
    label: "Open task board",
    keywords: "org todo tasks",
    scope: "app",
    run: () => open("board"),
  },
];
