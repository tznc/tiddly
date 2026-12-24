import { Plus } from "lucide-react";
import { useId, useRef, useState, type ReactElement } from "react";

import type { NoteType } from "../lib/note-types";
import { NoteTypeIcon } from "./note-type-icon";
import { Button } from "./ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";

interface NewMenuProps {
  /** Read each time the menu opens, so a plugin's kinds come and go with it. */
  listTypes: () => NoteType[];
  /** Creates a note of this kind. Returns true when the new note takes the focus. */
  onCreate: (type: NoteType) => boolean;
}

export function NewMenu({ listTypes, onCreate }: NewMenuProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [types, setTypes] = useState<NoteType[]>([]);
  const noteTakesFocus = useRef(false);
  const justOpened = useRef(false);
  const id = useId();
  return (
    <DropdownMenu
      modal={false}
      open={open}
      onOpenChange={(next) => {
        justOpened.current = next;
        if (next) {
          noteTakesFocus.current = false;
          setTypes(listTypes());
        }
        setOpen(next);
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          aria-label="New…"
          title="New…"
          data-tiddly-part="header:new"
          className="h-7 shrink-0 gap-1.5 px-2.5 py-0 text-[11.5px] font-medium max-md:size-(--icon-button) max-md:justify-center max-md:border-transparent max-md:bg-transparent max-md:px-0 max-md:shadow-none [-webkit-app-region:no-drag]"
        >
          <Plus aria-hidden />
          <span className="max-md:hidden">New…</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={8}
        aria-label="New…"
        className="w-72 max-w-[calc(100vw-1rem)]"
        onFocus={(event) => {
          // After a mouse press Radix focuses the menu itself. Enter must still pick the first kind.
          if (justOpened.current && event.target === event.currentTarget) {
            event.currentTarget.querySelector<HTMLElement>("[role=menuitem]")?.focus();
          }
          justOpened.current = false;
        }}
        onCloseAutoFocus={(event) => {
          if (noteTakesFocus.current) event.preventDefault();
        }}
      >
        {types.map((type, index) => (
          <DropdownMenuItem
            key={type.id}
            textValue={type.name}
            aria-labelledby={`${id}-name-${index}`}
            aria-describedby={type.description ? `${id}-description-${index}` : undefined}
            onSelect={() => {
              noteTakesFocus.current = onCreate(type);
            }}
          >
            <NoteTypeIcon name={type.icon} />
            <span className="flex min-w-0 flex-col">
              <span id={`${id}-name-${index}`} className="truncate">
                {type.name}
              </span>
              {type.description && (
                <span id={`${id}-description-${index}`} className="truncate text-xs text-muted-foreground">
                  {type.description}
                </span>
              )}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
