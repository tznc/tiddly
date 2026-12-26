import type { Editor as TiptapEditor } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";

let opened = 0;

/** The notes that the user left for another field or window. */
const left = new WeakSet<Node>();

/** Lets a menu whose rows are found late know that the user has left the note meanwhile. */
export const watchFocus = () =>
  new Plugin({
    props: {
      handleDOMEvents: {
        blur: (view) => void left.add(view.dom),
        focus: (view) => void left.delete(view.dom),
      },
    },
  });

/**
 * The box of the slash menu or the citation menu. It stays by the cursor, and hides while the focus is out of the
 * note, so that it does not cover another field. It is a listbox to a screen reader, though the focus stays in the note.
 */
export const openMenuPopup = (
  editor: TiptapEditor,
  label: string,
  className: string,
  cursor: () => DOMRect | null | undefined,
) => {
  const note = editor.view.dom;
  const root = document.body.appendChild(document.createElement("div"));
  root.className = `${className} fixed z-[9999] overflow-auto rounded-[10px] border border-border bg-popover py-1 shadow-lg`;
  root.id = `tiddly-menu-${++opened}`;
  root.setAttribute("role", "listbox");
  root.setAttribute("aria-label", label);
  note.setAttribute("aria-controls", root.id);
  // A press on the scrollbar or the padding must not take the focus from the note.
  root.addEventListener("mousedown", (event) => event.preventDefault());

  /** Below the cursor, or above it where there is more room, and never past the window's edges. */
  const place = () => {
    const rect = cursor();
    if (!rect) return;
    const scroller = root.querySelector(".overflow-y-auto") ?? root;
    const { scrollTop } = scroller;
    // Measured at the left edge and at full height: near the right edge the box would be squeezed.
    root.style.left = "0px";
    root.style.maxHeight = "";
    const under = window.innerHeight - rect.bottom - 14;
    const over = rect.top - 14;
    const up = root.offsetHeight > under && over > under;
    if (root.offsetHeight > (up ? over : under)) root.style.maxHeight = `${Math.max(120, up ? over : under)}px`;
    root.style.top = `${up ? Math.max(8, rect.top - 6 - root.offsetHeight) : rect.bottom + 6}px`;
    root.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - root.offsetWidth - 8))}px`;
    root.style.visibility = rect.bottom < 0 || rect.top > window.innerHeight ? "hidden" : "";
    scroller.scrollTop = scrollTop;
  };
  // Capture: the note scrolls in a container of its own, and its scroll events do not bubble.
  const follow = (event: Event) => {
    if (!(event.target instanceof Node && root.contains(event.target))) place();
  };
  // Hidden, not closed: a user who looked something up in another window goes on where they were.
  const showOrHide = () => {
    root.style.display = left.has(note) ? "none" : "";
    place();
  };
  showOrHide();
  note.addEventListener("blur", showOrHide);
  note.addEventListener("focus", showOrHide);
  window.addEventListener("scroll", follow, true);
  window.addEventListener("resize", follow);

  return {
    root,
    place,
    /** Call after the rows are drawn: they are the buttons, and `chosen` is -1 for none. */
    select: (chosen: number) => {
      note.removeAttribute("aria-activedescendant");
      root.querySelectorAll("button").forEach((row, index) => {
        row.id = `${root.id}-${index}`;
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", String(index === chosen));
        if (index === chosen) note.setAttribute("aria-activedescendant", row.id);
      });
    },
    close: () => {
      note.removeEventListener("blur", showOrHide);
      note.removeEventListener("focus", showOrHide);
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
      note.removeAttribute("aria-controls");
      note.removeAttribute("aria-activedescendant");
      root.remove();
    },
  };
};
