import { Command, useCommandState } from "cmdk";
import { ChevronsUpDown } from "lucide-react";
import { type ComponentProps, useEffect, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { Button } from "./button";
import { FieldLabel } from "./field";
import { Input } from "./input";
import { Popover, PopoverAnchor, PopoverContentInPlace } from "./popover";

type ComboboxProps = Omit<ComponentProps<typeof Input>, "value" | "onSelect"> & {
  label: string;
  items: string[];
  value: string;
  onValueChange: (value: string) => void;
  onSelect: (item: string) => void;
  /** The items that fit the typed text. */
  filter?: (items: string[], text: string) => string[];
};

const containsText = (items: string[], text: string) =>
  items.filter((item) => item.toLowerCase().includes(text.toLowerCase()));

/** Reports the id of the highlighted row: cmdk does not set it for a list that has just opened. */
function ActiveRow({ onChange }: { onChange: (id: string | undefined) => void }) {
  const value = useCommandState((state) => state.value);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    onChange(ref.current?.closest("[role=listbox]")?.querySelector('[aria-selected="true"]')?.id);
  }, [value, onChange]);
  return <span hidden ref={ref} />;
}

/**
 * shadcn Combobox whose text is typed in the field itself: any text is a value, and the list floats over what is
 * below it. The list is not portalled, so it scrolls inside a modal dialog.
 */
export function Combobox({
  label,
  items,
  value,
  onValueChange,
  onSelect,
  filter = containsText,
  className,
  ...props
}: ComboboxProps) {
  const [list, setList] = useState<"all" | "matches" | null>(null);
  const [activeId, setActiveId] = useState<string>();
  const anchor = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const text = value.trim();
  const shown = list === "all" ? items : list && text ? filter(items, text) : [];
  const open = shown.length > 0;
  const close = () => setList(null);

  return (
    // Without the empty value, a list would open with the last highlight, not on its first row.
    <Command
      className="flex flex-col gap-3"
      label={label}
      shouldFilter={false}
      value={open ? undefined : ""}
      vimBindings={false}
    >
      <FieldLabel onClick={() => input.current?.focus()}>{label}</FieldLabel>
      <Popover onOpenChange={close} open={open}>
        <PopoverAnchor asChild>
          <div className="relative" ref={anchor}>
            <Command.Input
              asChild
              onValueChange={(next) => {
                onValueChange(next);
                setList("matches");
              }}
              value={value}
            >
              <Input
                {...props}
                aria-expanded={open}
                aria-activedescendant={open ? activeId : undefined}
                // cmdk points this at its list, which is not there while closed.
                {...(open ? null : { "aria-controls": undefined })}
                className={cn("pr-11", className)}
                onKeyDown={(event) => {
                  if (event.key === "Tab") return close();
                  if (open && event.key !== "Home" && event.key !== "End") return;
                  // cmdk would take these keys: without a list they are the field's, and Home and End always are.
                  event.stopPropagation();
                  if (!open && event.key === "ArrowDown") {
                    event.preventDefault();
                    setList(text && !items.includes(value) ? "matches" : "all");
                  }
                }}
                ref={input}
              />
            </Command.Input>
            <Button
              aria-label="Show list"
              className="absolute top-px right-px h-[calc(100%-2px)] w-11 justify-center text-muted-foreground"
              onClick={() => {
                setList(open && list === "all" ? null : "all");
                input.current?.focus();
              }}
              onMouseDown={(event) => event.preventDefault()}
              tabIndex={-1}
              type="button"
              variant="ghost"
            >
              <ChevronsUpDown />
            </Button>
          </div>
        </PopoverAnchor>
        <PopoverContentInPlace
          align="start"
          className="z-50 w-[var(--radix-popover-trigger-width)] rounded-md border bg-popover p-1 text-popover-foreground shadow-md outline-none"
          collisionPadding={8}
          // The focus stays in the field.
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (anchor.current?.contains(event.target as Node)) event.preventDefault();
          }}
          onMouseDown={(event) => event.preventDefault()}
          onOpenAutoFocus={(event) => event.preventDefault()}
          // The list is the popup, not a second dialog.
          role="presentation"
          sideOffset={4}
        >
          <Command.List className="max-h-[min(15rem,calc(var(--radix-popover-content-available-height)-0.625rem))] overflow-y-auto overscroll-contain">
            <ActiveRow onChange={setActiveId} />
            {shown.map((item) => (
              <Command.Item
                className="flex min-h-9 cursor-pointer items-center rounded-sm px-2 py-1 text-sm text-foreground data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground max-sm:min-h-[44px] pointer-coarse:min-h-[44px]"
                key={item}
                onSelect={() => {
                  close();
                  onSelect(item);
                }}
                value={item}
              >
                <span className="min-w-0 break-words [overflow-wrap:anywhere]">{item}</span>
              </Command.Item>
            ))}
          </Command.List>
        </PopoverContentInPlace>
      </Popover>
    </Command>
  );
}
