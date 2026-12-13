export interface TwWidget {
  parentDomNode: Element | null;
  domNodes: Node[];
  wiki: unknown;
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  execute(): void;
  render(parent: Element, nextSibling: Element | null): void;
  refresh(changedTiddlers: Record<string, boolean>): boolean;
  refreshSelf(): void;
  destroy?(): void;
  getAttribute(name: string, defaultText?: string): string;
  getVariable(name: string, options?: unknown): string;
  dispatchEvent(event: Record<string, unknown>): boolean;
}

export type TwWidgetClass = new (parseTreeNode?: unknown, options?: unknown) => TwWidget;

export type TwRequire = (path: string) => { widget: TwWidgetClass };
