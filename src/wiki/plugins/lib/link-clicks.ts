/** Takes over clicks on links in the wiki's page: for the browser pane, and for the shell. */
export const installLinkClicks = (
  doc: Document,
  wants: (href: string, event: MouseEvent) => boolean,
  open: (href: string) => void,
  capture = false,
): (() => void) => {
  let editing = false;
  let down = { x: 0, y: 0 };
  // Asked on mousedown: by the time of the click, the editor has taken the focus.
  const onDown = (event: MouseEvent) => {
    const editor = (event.target as Element | null)?.closest?.("[contenteditable=true]");
    editing = Boolean(editor?.contains(doc.activeElement));
    down = { x: event.clientX, y: event.clientY };
  };
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey) return;
    const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
    const href = link?.getAttribute("href")?.trim() ?? "";
    const editor = link?.closest<HTMLElement>("[contenteditable=true]");
    // While the note is being edited, a click places the caret.
    if (!link || (editor && editing) || !wants(href, event)) return;
    // A drag over a link's text selects it. A click from the keyboard has no `detail`.
    if (editor && event.detail && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) return;
    event.preventDefault();
    event.stopPropagation();
    // The click was not the start of an edit, so the next one on a link opens it too.
    if (editor?.contains(doc.activeElement)) (doc.activeElement as HTMLElement).blur();
    // The second click of a double click is the same request.
    if (event.detail <= 1) open(href);
  };
  doc.addEventListener("mousedown", onDown, true);
  doc.addEventListener("click", onClick, capture);
  return () => {
    doc.removeEventListener("mousedown", onDown, true);
    doc.removeEventListener("click", onClick, capture);
  };
};
