export const CARD = "[data-kanban-card]";

/** A place on the board. `index` counts the column's cards without the moved one. */
export interface Drop {
  column: string;
  index: number;
}

export const cardId = (element: Element | null | undefined) => element?.getAttribute("data-kanban-card") ?? "";
export const findCardElement = (root: Element | null, id: string) =>
  [...(root?.querySelectorAll<HTMLElement>(CARD) ?? [])].find((element) => cardId(element) === id);
