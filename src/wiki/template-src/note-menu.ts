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

const currentMenu = () => document.querySelector<HTMLElement>(".tiddly-note-menu");
const popupOf = (menu: HTMLElement) => menu.parentElement as HTMLElement;
const triggerOf = (menu: HTMLElement) => popupOf(menu).previousElementSibling as HTMLElement;
const itemsOf = (menu: HTMLElement) =>
  [...menu.querySelectorAll<HTMLElement>("button")].filter((item) => item.checkVisibility?.() ?? true);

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
  popup.style.left = `${left - origin.left}px`;
  popup.style.top = `${top - origin.top}px`;
  menu.style.maxHeight = `${maxHeight}px`;
}

/** `onRefresh` runs its callback after each TiddlyWiki page refresh; `close` closes open popups. */
export function installNoteMenu(onRefresh: (callback: () => void) => void, close: () => void) {
  let closedIn: Element | null = null;

  onRefresh(() => {
    const menu = currentMenu();
    if (menu) {
      for (const item of menu.querySelectorAll("button")) {
        item.setAttribute("role", "menuitem");
        item.tabIndex = -1;
      }
      place(menu);
      if (!menu.contains(document.activeElement)) {
        const opened = menu.querySelector<HTMLElement>('[aria-expanded="true"]');
        (opened ?? itemsOf(menu)[0])?.focus({ preventScroll: true });
      }
    }
    // The refresh draws the button again, so it can take the focus only now.
    closedIn?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus();
    closedIn = null;
  });

  window.addEventListener("resize", () => {
    const menu = currentMenu();
    if (menu) place(menu);
  });

  document.addEventListener(
    "keydown",
    (event) => {
      const menu = currentMenu();
      if (!menu) return;
      if (event.key === "Escape" || event.key === "Tab") {
        closedIn = menu.closest(".tc-tiddler-frame");
        close();
      } else {
        const items = itemsOf(menu);
        const at = items.indexOf(document.activeElement as HTMLElement);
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
