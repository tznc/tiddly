import { Check, Copy, Ellipsis, LayoutDashboard, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";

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
import { Input } from "../components/ui/input";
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
  /** A new dashboard starts with its name open for editing, and a renamed one with its name focused. */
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

function NameField({
  title,
  rename,
  close,
}: Pick<HeaderProps, "title" | "rename"> & { close: (keepFocus: boolean) => void }) {
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);
  const unnamed = isUnnamed(title);
  const save = (typed: string, keepFocus: boolean) => {
    const name = unnamed && !typed.trim() ? title : typed;
    const problem = cancelled.current ? null : rename(name, keepFocus);
    setError(problem);
    if (!problem) close(keepFocus);
  };
  return (
    <form
      className="min-w-0 flex-[1_1_12rem]"
      onSubmit={(event) => {
        event.preventDefault();
        save(new FormData(event.currentTarget).get("name") as string, true);
      }}
    >
      <Input
        name="name"
        aria-label="Dashboard name"
        aria-invalid={error !== null}
        aria-describedby={error ? "tiddly-dashboard-name-error" : undefined}
        autoComplete="off"
        autoFocus
        className="max-w-sm selection:bg-accent selection:text-accent-foreground"
        defaultValue={unnamed ? "" : title}
        placeholder={unnamed ? title : undefined}
        onBlur={(event) => save(event.target.value, false)}
        onFocus={(event) => event.target.select()}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          cancelled.current = true;
          close(true);
        }}
      />
      {error && (
        <p id="tiddly-dashboard-name-error" role="alert" className="mt-1 mb-0 text-xs text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

export function DashboardHeader(props: HeaderProps): ReactElement {
  const { title, isHome, isStart, moveToTrash } = props;
  const [renaming, setRenaming] = useState(props.nameOnOpen === "edit");
  const heading = useRef<HTMLHeadingElement>(null);
  const focusHeading = useRef(props.nameOnOpen === "focus");
  useEffect(() => {
    if (renaming || !focusHeading.current) return;
    focusHeading.current = false;
    heading.current?.focus({ preventScroll: true });
  }, [renaming]);
  const [resetting, setResetting] = useState(false);
  const editName = useRef(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  return (
    <>
      {renaming ? (
        <NameField
          title={title}
          rename={props.rename}
          close={(keepFocus) => {
            focusHeading.current = keepFocus;
            setRenaming(false);
          }}
        />
      ) : (
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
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
              // The menu returns focus to its button when it closes, which would end the rename at once.
              onCloseAutoFocus={(event) => {
                if (!editName.current) return;
                event.preventDefault();
                editName.current = false;
                setRenaming(true);
              }}
            >
              {!isHome && (
                <DropdownMenuItem onSelect={() => (editName.current = true)}>
                  <Pencil aria-hidden /> Rename
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={props.duplicate}>
                <Copy aria-hidden /> Duplicate
              </DropdownMenuItem>
              <DropdownMenuItem disabled={isStart} onSelect={props.openAtStart}>
                <Check aria-hidden className={isStart ? "" : "invisible"} />
                {isStart ? "Opens at start" : "Open at start"}
              </DropdownMenuItem>
              {isHome && (
                <DropdownMenuItem onSelect={() => setResetting(true)}>
                  <RotateCcw aria-hidden /> Reset Home…
                </DropdownMenuItem>
              )}
              {!isHome && moveToTrash && (
                <DropdownMenuItem onSelect={moveToTrash}>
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
              <Button className="justify-center">Cancel</Button>
            </DialogClose>
            <DialogClose asChild>
              <Button className="justify-center" onClick={props.reset}>
                Reset Home
              </Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
