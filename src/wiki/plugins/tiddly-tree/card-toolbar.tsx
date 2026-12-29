import {
  ArrowDown,
  ArrowUp,
  BetweenHorizontalStart,
  CornerDownRight,
  IndentDecrease,
  IndentIncrease,
  Pencil,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { Toolbar } from "radix-ui";
import { Popper } from "radix-ui/internal";
import { Fragment, useLayoutEffect, useRef, useState, type FocusEvent, type ReactElement, type Ref } from "react";

import { Button } from "../components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../components/ui/tooltip";
import { cn } from "../lib/utils";
import type { CardAction } from "./board";
import { toolbarGoesBelow } from "./column-scroll";

type ActionItem = { id: CardAction; label: string; short: string; icon: LucideIcon; shortcut?: string };

/** `short` shows under the icon on a touch screen, where no tooltip gives the name. */
const GROUPS: ActionItem[][] = [
  [{ id: "edit", label: "Edit card", short: "Edit", icon: Pencil, shortcut: "Enter" }],
  [
    { id: "addChild", label: "Add child card", short: "Child", icon: CornerDownRight },
    { id: "addAfter", label: "Add card after", short: "After", icon: BetweenHorizontalStart, shortcut: "⌘Enter" },
  ],
  [
    { id: "outdent", label: "Outdent", short: "Outdent", icon: IndentDecrease, shortcut: "⇧Tab" },
    { id: "indent", label: "Indent", short: "Indent", icon: IndentIncrease, shortcut: "Tab" },
  ],
  [
    { id: "moveUp", label: "Move up", short: "Up", icon: ArrowUp },
    { id: "moveDown", label: "Move down", short: "Down", icon: ArrowDown },
  ],
  [{ id: "delete", label: "Delete card", short: "Delete", icon: Trash2, shortcut: "⌫" }],
];

/** The element and each ancestor that clips it, so the toolbar stays inside what is really visible. */
function clippingBoundary(element: HTMLElement | null): HTMLElement[] {
  const boundary: HTMLElement[] = [];
  for (let el = element; el; el = el.parentElement) {
    if (getComputedStyle(el).overflow !== "visible") boundary.push(el);
  }
  return boundary;
}

interface CardToolbarProps {
  toolbarRef: Ref<HTMLDivElement>;
  /** Looks up the card's element. The element changes when the card moves to another column. */
  getCard: () => HTMLElement | null;
  board: HTMLElement | null;
  editing: boolean;
  disabled: Partial<Record<CardAction, boolean>>;
  onAction: (action: CardAction) => void;
  onEscape: () => void;
  onHover: (inside: boolean) => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
}

/** Floating actions beside a card: right of it, left when the right has no room, below on a very narrow or short board. */
export function CardToolbar({
  toolbarRef,
  getCard,
  board,
  editing,
  disabled,
  onAction,
  onEscape,
  onHover,
  onBlur,
}: CardToolbarProps): ReactElement {
  const anchorRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    anchorRef.current = getCard();
  });

  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    if (!board) return;
    const measure = () => {
      const size = parseFloat(getComputedStyle(board).getPropertyValue("--icon-button"));
      setNarrow(toolbarGoesBelow(board.clientWidth, board.clientHeight, GROUPS.flat().length, size));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(board);
    return () => observer.disconnect();
  }, [board]);

  return (
    <Popper.Root>
      <Popper.Anchor virtualRef={anchorRef} />
      <Popper.Content
        side={narrow ? "bottom" : "right"}
        align="start"
        collisionBoundary={clippingBoundary(board)}
        collisionPadding={{ top: 4, bottom: 4 }}
        hideWhenDetached
        // The padding belongs to the toolbar, so the pointer crosses no gap on its way from the card.
        className={cn("z-40", narrow ? "py-1" : "px-1")}
        onPointerEnter={() => onHover(true)}
        onPointerLeave={() => onHover(false)}
        // Keeps focus, and so the cursor, in the text being edited.
        onMouseDown={(event) => event.preventDefault()}
        onBlur={onBlur}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          onEscape();
        }}
      >
        <TooltipProvider delayDuration={300}>
          <Toolbar.Root
            ref={toolbarRef}
            orientation={narrow ? "horizontal" : "vertical"}
            aria-label="Card actions"
            className={cn(
              // No size that follows the room left: it resizes during a page change, and ResizeObserver then errors.
              "flex rounded-lg border border-border bg-background shadow-md",
              narrow ? "max-w-[260px] flex-wrap" : "flex-col",
            )}
          >
            {GROUPS.map((group, index) => (
              <Fragment key={group[0].id}>
                {index > 0 && (
                  <Toolbar.Separator
                    className={cn(
                      "shrink-0 bg-border",
                      narrow ? "my-2 w-px pointer-coarse:hidden" : "mx-2 my-0.5 h-px",
                    )}
                  />
                )}
                {group.map(({ id, label, short, icon: Icon, shortcut }) => (
                  <Tooltip key={id}>
                    <TooltipTrigger asChild>
                      <Toolbar.Button asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={label}
                          // Not `disabled`: the button keeps its tooltip, and keeps focus when a move reaches the end.
                          aria-disabled={Boolean(disabled[id])}
                          className={cn(
                            "text-muted-foreground pointer-coarse:w-16 pointer-coarse:flex-col pointer-coarse:gap-0.5 aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-transparent",
                            id === "delete" && "hover:text-destructive",
                          )}
                          onClick={() => {
                            if (!disabled[id]) onAction(id);
                          }}
                        >
                          <Icon aria-hidden className="pointer-coarse:my-0" />
                          <span aria-hidden className="hidden text-[11px] leading-none pointer-coarse:block">
                            {short}
                          </span>
                        </Button>
                      </Toolbar.Button>
                    </TooltipTrigger>
                    <TooltipContent side="right">
                      {label}
                      {/* The other keys type or leave the text while the card is being edited. */}
                      {shortcut && (!editing || id === "addAfter") && (
                        <kbd className="font-sans opacity-70">{shortcut}</kbd>
                      )}
                    </TooltipContent>
                  </Tooltip>
                ))}
              </Fragment>
            ))}
          </Toolbar.Root>
        </TooltipProvider>
      </Popper.Content>
    </Popper.Root>
  );
}
