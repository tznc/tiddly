/**
 * DOM parts for Home tiles built without React. The classes are in the dashboard plugin's stylesheet;
 * React and wikitext tiles use the same class names.
 */
export const tileText = (text: string): HTMLElement => {
  const line = document.createElement("p");
  line.className = "tiddly-tile-text";
  line.textContent = text;
  return line;
};

export const tileButton = (
  label: string,
  onClick: () => void,
  className: "tiddly-tile-action" | "tiddly-tile-row" = "tiddly-tile-action",
): HTMLButtonElement => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  // A row is cut off when it is too long for the tile.
  if (className === "tiddly-tile-row") button.title = label;
  button.onclick = onClick;
  return button;
};

export const tileGroup = (className: "tiddly-tile-list" | "tiddly-tile-actions", children: Node[]): HTMLElement => {
  const group = document.createElement("div");
  group.className = className;
  group.append(...children);
  return group;
};

/** Runs `draw`, which rebuilds `container`, and focuses the new copy of the focused `data-focus-key` element. */
export const keepFocus = (container: HTMLElement, draw: () => void): void => {
  const active = document.activeElement as HTMLElement | null;
  const key = active && container.contains(active) ? active.dataset.focusKey : undefined;
  draw();
  if (!key) return;
  const elements = [...container.querySelectorAll<HTMLElement>("[data-focus-key]")];
  elements.find((element) => element.dataset.focusKey === key)?.focus({ preventScroll: true });
};
