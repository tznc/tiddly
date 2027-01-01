/* The More menu of a note. TiddlyWiki opens it and closes it on a click outside. This file keeps it
 * inside the note column and adds the keys of a menu. */

type Rect = { left: number; top: number; right: number; bottom: number };

const EDGE = 4;

/** Places the menu under its button, or above when only that side has room. */
export function placeMenu(trigger: Rect, menu: { width: number; height: number }, bounds: Rect) {
  const below = bounds.bottom - trigger.bottom - 2 * EDGE;
  const above = trigger.top - bounds.top - 2 * EDGE;
  const opensUp = menu.height > below && above > below;
  const maxHeight = opensUp ? above : below;
  return {
    left: Math.max(bounds.left + EDGE, Math.min(trigger.right, bounds.right - EDGE) - menu.width),
    top: opensUp ? trigger.top - EDGE - Math.min(menu.height, maxHeight) : trigger.bottom + EDGE,
    maxHeight,
  };
}

// A closed menu stays in the page, so that a dialog one of its entries opened stays too.
const currentMenu = () => document.querySelector<HTMLElement>(".tc-popup:not([hidden]) > .tiddly-note-menu");
/** The AI actions open beside the menu and handle their own keys. */
const isInPopover = () => document.activeElement?.closest("[data-radix-popper-content-wrapper]");
const popupOf = (menu: HTMLElement) => menu.parentElement as HTMLElement;
const triggerOf = (menu: HTMLElement) => popupOf(menu).previousElementSibling as HTMLElement;
const itemsOf = (menu: HTMLElement) =>
  [...menu.querySelectorAll<HTMLElement>("button:not(.tiddly-note-star)")].filter(
    (item) => item.checkVisibility?.() ?? true,
  );

function place(menu: HTMLElement) {
  const popup = popupOf(menu);
  const column = (menu.closest("main") ?? document.body).getBoundingClientRect();
  menu.style.maxHeight = "";
  const { left, top, maxHeight } = placeMenu(
    triggerOf(menu).getBoundingClientRect(),
    { width: menu.offsetWidth, height: menu.offsetHeight },
    {
      left: Math.max(0, column.left),
      top: Math.max(0, column.top),
      right: Math.min(window.innerWidth, column.right),
      bottom: Math.min(window.innerHeight, column.bottom),
    },
  );
  const origin = (popup.offsetParent ?? document.body).getBoundingClientRect();
  // From the right edge: the left one moves while a button that lost its star leaves the toolbar.
  popup.style.left = `calc(100% + ${left - origin.right}px)`;
  popup.style.top = `${top - origin.top}px`;
  menu.style.maxHeight = `${maxHeight}px`;
}

function layOut(menu: HTMLElement) {
  for (const item of menu.querySelectorAll("button")) {
    if (!item.hasAttribute("role")) item.setAttribute("role", "menuitem");
    item.tabIndex = -1;
  }
  place(menu);
}

type Popups = { popups: unknown[]; cancel(level: number): void };

/** `onRefresh` runs its callback after each TiddlyWiki page refresh. */
export function installNoteMenu(onRefresh: (callback: () => void) => void, popups: () => Popups | undefined) {
  // A note that closes stays in the page during its animation, with its menu.
  const openMenu = () => (popups()?.popups.length ? currentMenu() : null);
  let closedIn: Element | null = null;
  // React draws its entries after the refresh.
  const entries = new MutationObserver(() => {
    const menu = openMenu();
    if (menu) layOut(menu);
  });

  onRefresh(() => {
    const menu = openMenu();
    entries.disconnect();
    if (menu) {
      layOut(menu);
      entries.observe(menu, { childList: true, subtree: true });
      if (!menu.contains(document.activeElement) && !isInPopover()) {
        const opened = menu.querySelector<HTMLElement>('[aria-expanded="true"]');
        (opened ?? itemsOf(menu)[0])?.focus({ preventScroll: true });
      }
    }
    // The refresh draws the button again, so it can take the focus only now.
    closedIn?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus();
    closedIn = null;
  });

  window.addEventListener("resize", () => {
    const menu = openMenu();
    if (menu) place(menu);
  });

  document.addEventListener(
    "keydown",
    (event) => {
      const menu = openMenu();
      if (!menu || isInPopover()) return;
      if (event.key === "Escape" || event.key === "Tab") {
        closedIn = menu.closest(".tc-tiddler-frame");
        popups()?.cancel(0);
      } else {
        const items = itemsOf(menu);
        const row = document.activeElement?.closest(".tiddly-note-menu-row");
        const star = row?.querySelector<HTMLElement>(".tiddly-note-star");
        const isOnStar = document.activeElement === star;
        const at = items.findIndex((item) => (isOnStar ? row?.contains(item) : item === document.activeElement));
        if (event.key === "ArrowRight") star?.focus();
        if (event.key === "ArrowLeft" && isOnStar) items[at]?.focus();
        const next = {
          ArrowDown: at + 1,
          ArrowUp: at < 0 ? -1 : at - 1,
          Home: 0,
          End: -1,
        }[event.key];
        if (next === undefined) return;
        items.at(next % items.length)?.focus();
      }
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
}
