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
  button.onclick = onClick;
  return button;
};

export const tileGroup = (className: "tiddly-tile-list" | "tiddly-tile-actions", children: Node[]): HTMLElement => {
  const group = document.createElement("div");
  group.className = className;
  group.append(...children);
  return group;
};
