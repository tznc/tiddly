import { Check, Copy, Ellipsis, LayoutDashboard, Pencil, RotateCcw, Trash2 } from "lucide-react";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
  type ReactElement,
  type RefObject,
} from "react";
import { createPortal, flushSync } from "react-dom";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { editableKind, oneLine, pasteOneLine, TITLE_FIELD_CLASS } from "../lib/title-field";
import { isUnnamed } from "./dashboard-actions";
import { AddTile, type AddTileProps } from "./add-tile";
import { TileTools, type TileToolsProps } from "./tile-tools";

export interface HeaderProps {
  title: string;
  isHome: boolean;
  /** False for Home's tiles inside an ordinary note, which has its own menu. */
  hasMenu: boolean;
  canEdit: boolean;
  isStart: boolean;
  /** A new dashboard starts with its title selected, and one renamed by Enter with its title focused. */
  nameOnOpen?: "edit" | "focus";
  /** Returns what is wrong with the name, or null. `keepFocus` is false when the user clicked elsewhere. */
  rename: (name: string, keepFocus: boolean) => string | null;
  duplicate: () => void;
  openAtStart: () => void;
  /** Missing when the Trash plugin is off. */
  moveToTrash?: () => void;
  reset: () => void;
  addTile: AddTileProps;
  /** Where an empty dashboard offers to add its first tile. */
  emptySlot?: HTMLElement;
  editing: boolean;
  setEditing: (editing: boolean) => void;
  /** Puts back the tile that was removed last, while there is one. */
  undo?: { name: string; run: () => void };
  /** Read out after each change. */
  status: string;
  /** The controls of each tile and the element in the tile that holds them. */
  tools: Array<TileToolsProps & { slot: HTMLElement }>;
}

/** A dashboard's title, typed in place like a note's. Clicking away saves it. */
function TitleField({
  title,
  rename,
  field,
  save,
  held,
  autoEdit,
}: Pick<HeaderProps, "title" | "rename"> & {
  field: RefObject<HTMLDivElement>;
  /** Saves what is typed now, for a menu item that acts on the dashboard. */
  save: MutableRefObject<() => void>;
  /** True while the menu is about to bring the cursor back here. */
  held: MutableRefObject<boolean>;
  autoEdit: HeaderProps["nameOnOpen"];
}) {
  const [problem, setProblem] = useState<string | null>(null);
  // Kept apart from the element, which is already gone when a redraw makes us save.
  const typed = useRef<string>(undefined);
  const shown = isUnnamed(title) ? "" : title;
  const showSaved = () => {
    typed.current = undefined;
    if (field.current && field.current.textContent !== shown) field.current.textContent = shown;
  };
  const commit = (keepFocus: boolean): boolean => {
    if (typed.current === undefined) return true;
    const name = oneLine(typed.current).trim() || title;
    const refused = rename(name, keepFocus);
    if (refused || name === title) showSaved();
    typed.current = undefined;
    setProblem(refused);
    return !refused;
  };
  save.current = () => commit(false);
  useLayoutEffect(showSaved, [title]);

  // A save draws the dashboard again, which would take away what a click just opened. So it waits for
  // the click to end, and for a menu, a dialog or a field that the click led to.
  useEffect(() => {
    const element = field.current!;
    const doc = element.ownerDocument;
    const page = element.closest(".home-grid-page");
    const listening = new AbortController();
    const options = { capture: true, signal: listening.signal };
    let pressed = false;
    const settle = () => {
      const active = doc.activeElement;
      if (listening.signal.aborted || pressed || held.current || active === element) return;
      if (page?.querySelector('[aria-haspopup][aria-expanded="true"]')) return;
      if (page?.contains(active) && active?.matches("input, textarea, select, [contenteditable]")) return;
      save.current();
    };
    const later = () => void setTimeout(settle);
    const release = () => {
      pressed = false;
      later();
    };
    doc.addEventListener("pointerdown", () => (pressed = true), options);
    doc.addEventListener("pointerup", release, options);
    doc.addEventListener("pointercancel", release, options);
    doc.addEventListener("focusin", later, options);
    doc.addEventListener("focusout", later, options);
    if (autoEdit) {
      element.focus({ preventScroll: true });
      doc.getSelection()?.selectAllChildren(element);
    }
    // After Enter the cursor goes on at the end of the name.
    if (autoEdit === "focus") doc.getSelection()?.collapseToEnd();
    return () => {
      // The dashboard is going away, so this is the last chance to save.
      save.current();
      listening.abort();
    };
  }, []);

  return (
    <div className="relative min-w-0 flex-[1_1_12rem]">
      <h1>
        <div
          ref={field}
          className={TITLE_FIELD_CLASS}
          contentEditable={editableKind()}
          suppressContentEditableWarning
          tabIndex={0}
          role="textbox"
          aria-label="Dashboard name"
          aria-placeholder={shown ? undefined : title}
          aria-describedby={problem ? "tiddly-dashboard-name-error" : undefined}
          spellCheck
          onInput={(event) => {
            typed.current = event.currentTarget.textContent ?? "";
            setProblem(null);
            // Browsers leave a <br> behind when the last letter goes, and the placeholder needs an empty field.
            if (!field.current?.textContent) field.current?.replaceChildren();
          }}
          onPaste={pasteOneLine}
          onKeyDown={(event) => {
            // Japanese, Chinese and Korean typing uses these keys to end a word.
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") {
              event.preventDefault();
              if (!commit(true)) window.getSelection()?.selectAllChildren(event.currentTarget);
            }
            if (event.key === "Escape") {
              event.stopPropagation();
              showSaved();
              setProblem(null);
              event.currentTarget.blur();
            }
          }}
        />
      </h1>
      {/* Over the tiles, so that they do not move. */}
      {problem && (
        <p
          id="tiddly-dashboard-name-error"
          role="alert"
          className="pointer-events-none absolute top-full left-0 z-10 m-0 rounded-md border border-border bg-popover px-2 py-1 text-sm text-destructive shadow-sm"
        >
          {problem}
        </p>
      )}
    </div>
  );
}

export function DashboardHeader(props: HeaderProps): ReactElement {
  const { title, isHome, isStart, moveToTrash } = props;
  // The menu's Rename also works where a click does not: on tiles that come from another note.
  const [renameAsked, setRenameAsked] = useState(false);
  const isEditable = !isHome && props.hasMenu && (props.canEdit || renameAsked);
  const field = useRef<HTMLDivElement>(null);
  const save = useRef(() => {});
  const saved = (run: () => void) => () => {
    save.current();
    run();
  };
  const [resetting, setResetting] = useState(false);
  const editName = useRef(false);
  const duplicated = useRef(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  return (
    <>
      {isEditable ? (
        <TitleField
          title={title}
          rename={props.rename}
          field={field}
          save={save}
          held={editName}
          autoEdit={props.nameOnOpen}
        />
      ) : (
        <h1>{title}</h1>
      )}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {props.editing && props.undo && (
          <Button
            aria-label={`Undo: put back ${props.undo.name}`}
            title={`Undo: put back ${props.undo.name}`}
            onClick={props.undo.run}
          >
            Undo
          </Button>
        )}
        {props.editing && props.canEdit && !props.emptySlot && <AddTile {...props.addTile} />}
        {props.hasMenu && props.canEdit && !props.emptySlot && (
          <Button aria-pressed={props.editing} onClick={() => props.setEditing(!props.editing)}>
            {!props.editing && <LayoutDashboard aria-hidden />} {props.editing ? "Done" : "Edit tiles"}
          </Button>
        )}
        {props.hasMenu && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={menuButton} aria-label="Dashboard menu" title="Dashboard menu" variant="ghost" size="icon">
                <Ellipsis aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              // The menu returns focus to its button when it closes, but the cursor belongs in the title.
              onCloseAutoFocus={(event) => {
                // The copy has the cursor already, and this page is still on screen while it leaves.
                if (duplicated.current) {
                  duplicated.current = false;
                  return event.preventDefault();
                }
                if (!editName.current) return;
                event.preventDefault();
                editName.current = false;
                flushSync(() => setRenameAsked(true));
                field.current?.focus({ preventScroll: true });
                if (field.current) window.getSelection()?.selectAllChildren(field.current);
              }}
            >
              {!isHome && (
                <DropdownMenuItem onSelect={() => (editName.current = true)}>
                  <Pencil aria-hidden /> Rename
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={() => {
                  duplicated.current = true;
                  saved(props.duplicate)();
                }}
              >
                <Copy aria-hidden /> Duplicate
              </DropdownMenuItem>
              <DropdownMenuItem disabled={isStart} onSelect={saved(props.openAtStart)}>
                <Check aria-hidden className={isStart ? "" : "invisible"} />
                {isStart ? "Opens at start" : "Open at start"}
              </DropdownMenuItem>
              {isHome && (
                <DropdownMenuItem onSelect={() => setResetting(true)}>
                  <RotateCcw aria-hidden /> Reset Home…
                </DropdownMenuItem>
              )}
              {!isHome && moveToTrash && (
                <DropdownMenuItem onSelect={saved(moveToTrash)}>
                  <Trash2 aria-hidden /> Move to Trash
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <p role="status" className="sr-only">
        {props.status}
      </p>
      {props.tools.map(({ slot, ...tool }, index) => (
        <Fragment key={index}>{createPortal(<TileTools {...tool} />, slot)}</Fragment>
      ))}
      {props.canEdit && props.emptySlot && createPortal(<AddTile {...props.addTile} />, props.emptySlot)}
      <Dialog open={resetting} onOpenChange={setResetting}>
        <DialogContent
          className="gap-3 sm:max-w-md"
          // A menu item opened the dialog and is gone, so the focus would fall to the page.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            menuButton.current?.focus();
          }}
        >
          <DialogTitle>Reset Home?</DialogTitle>
          <DialogDescription>
            Home shows every tile again and your other changes to Home are lost. Your notes do not change.
          </DialogDescription>
          <DialogFooter>
            <DialogClose asChild>
              <Button>Cancel</Button>
            </DialogClose>
            <DialogClose asChild>
              <Button onClick={props.reset}>Reset Home</Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
