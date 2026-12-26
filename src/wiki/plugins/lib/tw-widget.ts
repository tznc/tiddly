export interface TwWidget {
  parentDomNode: Element | null;
  domNodes: Node[];
  wiki: unknown;
  /** The document this widget renders into. `renderText` gives TiddlyWiki's fake DOM, which lacks most DOM APIs. */
  document: Document & { isTiddlyWikiFakeDom?: boolean };
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  execute(): void;
  render(parent: Element, nextSibling: Element | null): void;
  refresh(changedTiddlers: Record<string, boolean>): boolean;
  refreshSelf(): void;
  destroy?(): void;
  /** Called by TiddlyWiki's base `destroy()`, which then removes the widget's DOM nodes. */
  onDestroy?(): void;
  getAttribute(name: string, defaultText?: string): string;
  getVariable(name: string, options?: unknown): string;
  dispatchEvent(event: Record<string, unknown>): boolean;
  /** Runs action wikitext as a child of this widget. */
  invokeActionString(actions: string, widget: unknown, event: unknown, variables: Record<string, string>): boolean;
}

export type TwWidgetClass = new (parseTreeNode?: unknown, options?: unknown) => TwWidget;

export type TwRequire = (path: string) => { widget: TwWidgetClass };
