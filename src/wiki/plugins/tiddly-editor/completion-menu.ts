// The menu of names that opens at the caret in a field of source code, as in a code editor.
//
// It works on any field with `data-complete`. The value is the source around the field's text, with `|` in
// the place of that text: a field for the name of a macro has "<<|>>", and a whole block of source has "|".
import { complete } from "./completion";
import type { Completion, Completions, Names } from "./completion-core";
import { menuRowClass } from "./menu-row";

type Field = HTMLInputElement | HTMLTextAreaElement;

const MENU_ID = "tiddly-completion";
const COPIED = [
  "borderWidth",
  "boxSizing",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "letterSpacing",
  "lineHeight",
  "padding",
  "tabSize",
  "width",
] as const;

/** A browser does not say where the caret of a field is, so this draws the same text and measures that. */
const caretRect = (field: Field): DOMRect => {
  const document = field.ownerDocument;
  const style = getComputedStyle(field);
  const copy = document.createElement("div");
  for (const name of COPIED) copy.style[name] = style[name];
  const { left, top } = field.getBoundingClientRect();
  Object.assign(copy.style, {
    borderStyle: "solid",
    left: `${left - field.scrollLeft}px`,
    overflowWrap: "break-word",
    position: "fixed",
    top: `${top - field.scrollTop}px`,
    visibility: "hidden",
    whiteSpace: field.tagName === "INPUT" ? "pre" : "pre-wrap",
  });
  copy.textContent = field.value.slice(0, field.selectionEnd ?? 0);
  const caret = copy.appendChild(document.createElement("span"));
  caret.textContent = "\u200b";
  document.body.append(copy);
  const rect = caret.getBoundingClientRect();
  copy.remove();
  return rect;
};

/** Types `text` over the selection, so that the browser's Undo takes it back and the field's owner hears of it. */
const typeText = (field: Field, text: string) => {
  if (field.ownerDocument.execCommand?.("insertText", false, text)) return;
  field.setRangeText(text, field.selectionStart ?? 0, field.selectionEnd ?? 0, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
};

const fieldOf = (target: EventTarget | null): Field | null => {
  const field = target as Field | null;
  return field?.matches?.("[data-complete]") && !field.readOnly ? field : null;
};

/** Offers completion in the fields in `root`. Returns what stops it. `readNames` runs each time the menu opens. */
export const offerCompletion = (root: HTMLElement, readNames: () => Names): (() => void) => {
  const { ownerDocument: document } = root;
  let menu: HTMLElement | null = null;
  let open: (Completions & { field: Field; names: Names }) | null = null;
  let selected = 0;
  let taking = false;

  const close = () => {
    for (const name of ["aria-controls", "aria-activedescendant"]) open?.field.removeAttribute(name);
    menu?.remove();
    menu = open = null;
  };

  const place = () => {
    if (!menu || !open) return;
    const rect = caretRect(open.field);
    const below = rect.bottom + 4;
    const fits = below + menu.offsetHeight <= window.innerHeight;
    menu.style.top = `${fits ? below : Math.max(8, rect.top - 4 - menu.offsetHeight)}px`;
    menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  };

  const select = (index: number) => {
    selected = index;
    menu?.querySelectorAll("[role=option]").forEach((row, i) => {
      row.className = `${menuRowClass(i === index)} truncate`;
      row.setAttribute("aria-selected", String(i === index));
    });
    open?.field.setAttribute("aria-activedescendant", `${MENU_ID}-${index}`);
  };

  const take = ({ insert, caret }: Completion) => {
    const { field, from, to } = open!;
    close();
    taking = true;
    field.setSelectionRange(from, to);
    typeText(field, insert);
    field.setSelectionRange(from + caret, from + caret);
    taking = false;
    // `tag[` goes on to the notes.
    update(field);
  };

  const draw = (found: NonNullable<typeof open>) => {
    close();
    open = found;
    menu = document.createElement("div");
    menu.id = MENU_ID;
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", "Suggestions");
    menu.className =
      "fixed z-[9999] max-h-[300px] min-w-[220px] max-w-[320px] overflow-auto rounded-[10px] border border-border bg-popover py-1 font-mono text-sm shadow-lg";
    for (const [index, item] of found.options.entries()) {
      const row = menu.appendChild(document.createElement("div"));
      row.id = `${MENU_ID}-${index}`;
      row.setAttribute("role", "option");
      row.textContent = item.label;
      row.addEventListener("pointermove", () => index !== selected && select(index));
      row.addEventListener("click", () => take(item));
    }
    // The focus stays in the field.
    menu.addEventListener("mousedown", (event) => event.preventDefault());
    document.body.append(menu);
    found.field.setAttribute("aria-controls", MENU_ID);
    select(0);
    place();
  };

  /** Opens, changes or closes the menu for what is at the caret. `asked` is true for Ctrl+Space. */
  const update = (field: Field, asked = false) => {
    const { selectionStart: caret, selectionEnd, value } = field;
    if (caret === null || caret !== selectionEnd) return close();
    const [before, after] = field.dataset.complete!.split("|");
    const names = open?.names ?? readNames();
    const found = complete(before + value + after, before.length + caret, names);
    const typed = found && value.slice(found.from - before.length, caret);
    // A space or a bracket of its own does not open the menu, or Enter would type a name in place of a new line.
    const starts = typed || /(?:<[$/]?|<<|\{\{|\[|\\)$/.test(before + value.slice(0, caret));
    if (!found || (!asked && !starts) || found.options.some(({ insert }) => insert === typed)) return close();
    draw({ ...found, from: found.from - before.length, to: caret, field, names });
  };

  const onInput = (event: Event) => {
    const field = fieldOf(event.target);
    if (!field || taking || (event as InputEvent).isComposing) return;
    // Deleting text narrows an open menu, but opens none. Nor does a paste or Undo.
    if (open || ((event as InputEvent).inputType ?? "insertText") === "insertText") update(field);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const field = fieldOf(event.target);
    if (!field || event.isComposing || event.keyCode === 229) return;
    const size = open?.options.length ?? 0;
    if (event.key === " " && event.ctrlKey) update(field, true);
    else if (!open || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      select((selected + (event.key === "ArrowDown" ? 1 : size - 1)) % size);
      menu?.children[selected].scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "Enter" || event.key === "Tab") take(open.options[selected]);
    else if (event.key === "Escape") close();
    else {
      if (/^(Arrow|Home|End|Page)/.test(event.key)) close();
      return;
    }
    // The block around the field has its own use for these keys.
    event.preventDefault();
    event.stopPropagation();
  };

  root.addEventListener("input", onInput, true);
  root.addEventListener("keydown", onKeyDown, true);
  root.addEventListener("mousedown", close, true);
  root.addEventListener("focusout", close);
  document.addEventListener("scroll", place, { capture: true, passive: true });
  return () => {
    close();
    root.removeEventListener("input", onInput, true);
    root.removeEventListener("keydown", onKeyDown, true);
    root.removeEventListener("mousedown", close, true);
    root.removeEventListener("focusout", close);
    document.removeEventListener("scroll", place, { capture: true });
  };
};
