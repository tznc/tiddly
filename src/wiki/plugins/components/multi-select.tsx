import { Command } from "cmdk";
import { CheckIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { cn } from "../lib/utils";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Popover, PopoverAnchor, PopoverContentInPlace } from "./ui/popover";

export type MultiSelectOption = {
  label: string;
  value: string;
  icon?: ReactNode;
  group?: string;
};

type MultiSelectProps = {
  options: MultiSelectOption[];
  value?: string[];
  defaultValue?: string[];
  onValueChange?: (value: string[]) => void;
  creatable?: boolean;
  /** Why a typed name cannot be created. It shows in place of Create. */
  createProblem?: (name: string) => string | undefined;
  /** Show only what can still be added: no chips, and nothing that removes a selected value. */
  hideSelected?: boolean;
  disabled?: boolean;
  label?: string;
  placeholder?: string;
  createLabel?: string;
  emptyText?: string;
  icon?: ReactNode;
  className?: string;
};

const noRow = "\0";
const itemClass =
  "flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm text-foreground data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground";

export function MultiSelect({
  options,
  value,
  defaultValue = [],
  onValueChange,
  creatable = false,
  createProblem,
  hideSelected = false,
  disabled = false,
  label = "Select options",
  placeholder = label,
  createLabel = "Create",
  emptyText = "No results found.",
  icon,
  className,
}: MultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [internal, setInternal] = useState(defaultValue);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const [moved, setMoved] = useState(false);
  const [highlight, setHighlight] = useState(noRow);
  const selected = value ?? internal;
  const chips = hideSelected ? [] : selected;
  const shown = useRef(chips.length);
  useEffect(() => {
    // The input follows the last chip, which can be below the edge of a field that scrolls.
    if (chips.length > shown.current && fieldRef.current) fieldRef.current.scrollTop = fieldRef.current.scrollHeight;
    shown.current = chips.length;
  }, [chips.length]);

  const candidate = query.trim();
  const needle = candidate.toLowerCase();
  const isExact = (text: string) => text.toLowerCase() === needle;
  const wordStart = new RegExp(`(^|[^\\p{L}\\p{M}\\p{N}])${needle.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")}`, "u");
  const startsWord = (text: string) => wordStart.test(text.toLowerCase());
  const closeness = (text: string) =>
    [text === candidate, isExact(text), text.toLowerCase().startsWith(needle)].filter(Boolean).length;
  const unlisted = selected.filter((item) => !options.some((option) => option.value === item));
  const all: MultiSelectOption[] = [...options, ...unlisted.map((item) => ({ value: item, label: item }))];
  const matches = all
    .filter((option) => !(hideSelected && selected.includes(option.value)))
    .filter((option) => option.label.toLowerCase().includes(needle))
    .sort((a, b) => closeness(b.label) - closeness(a.label));
  const isNew = creatable && candidate !== "" && !all.some((option) => isExact(option.label) || isExact(option.value));
  const problem = isNew ? createProblem?.(candidate) : undefined;
  const canCreate = isNew && !problem;

  const update = (next: string[]) => {
    setInternal(next);
    onValueChange?.(next);
  };
  const remove = (item: string) => update(selected.filter((other) => other !== item));
  const choose = (item: string) => {
    setMoved(false);
    if (selected.includes(item)) remove(item);
    else update([...selected, item]);
    setQuery("");
  };

  const named = all.filter((option) => isExact(option.label));
  const same = named.filter((option) => option.label === candidate);
  const alreadyChosen =
    named.length > 0 && (same.length > 0 ? same : named).every((option) => selected.includes(option.value));
  const unaimed = (candidate === "" || alreadyChosen) && !moved;
  // cmdk highlights its first item by itself, so take that back until the user types or moves.
  useEffect(() => {
    if (unaimed) setHighlight(noRow);
  }, [unaimed, highlight]);

  // While typing, matches inside a word and then chosen ones go below Create, so Enter does not pick them by surprise.
  const place = (option: MultiSelectOption) => {
    if (candidate === "") return "top";
    if (selected.includes(option.value)) return "chosen";
    return startsWord(option.label) ? "top" : "inside";
  };
  const renderMatches = (where: ReturnType<typeof place>) => {
    const rows = matches.filter((option) => place(option) === where);
    return [...new Set(rows.map((option) => option.group))].map((group) => (
      <Command.Group
        key={group ?? ""}
        heading={group}
        className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-muted-foreground"
      >
        {rows
          .filter((option) => option.group === group)
          .map((option) => (
            <Command.Item
              className={itemClass}
              key={option.value}
              value={option.value}
              onSelect={() => choose(option.value)}
            >
              {option.icon}
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {selected.includes(option.value) ? <CheckIcon /> : null}
            </Command.Item>
          ))}
      </Command.Group>
    ));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (open && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) setMoved(true);
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey || unaimed)) event.preventDefault();
    else if (event.key === "Backspace" && query === "" && chips.length > 0) remove(chips[chips.length - 1]!);
    else if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setOpen(true);
    }
  };
  const keepOpenInside = (event: { target: EventTarget | null; preventDefault(): void }) => {
    const target = event.target as Node;
    // Removing a chip takes its x out of the page before this runs.
    if (!target.isConnected || rootRef.current?.contains(target)) event.preventDefault();
  };

  return (
    <Command
      ref={rootRef}
      label={label}
      shouldFilter={false}
      value={highlight}
      onValueChange={setHighlight}
      className={cn("w-full", className)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <div
            className={cn(
              "relative flex min-h-(--control-h) w-full cursor-text items-center rounded-md border border-input bg-background px-2 py-1 shadow-sm focus-within:ring-2 focus-within:ring-ring",
              disabled && "cursor-default opacity-50",
              icon && "pr-8",
            )}
            onMouseDown={(event) => {
              if (disabled || event.target === inputRef.current) return;
              event.preventDefault();
              if ((event.target as Element).closest("button")) return;
              inputRef.current?.focus();
              setOpen(true);
            }}
          >
            <div
              ref={fieldRef}
              className="flex max-h-(--multi-select-max-h) min-w-0 flex-1 flex-wrap items-center gap-1 overflow-y-auto"
            >
              {chips.map((item) => {
                const option = options.find((other) => other.value === item);
                const name = option?.label ?? item;
                return (
                  <Badge className="max-w-full gap-1 pr-1" key={item}>
                    {option?.icon}
                    <span className="truncate">{name}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      className="size-4 shrink-0 justify-center rounded-sm p-0 [&_svg]:my-0"
                      aria-label={`Remove ${name}`}
                      disabled={disabled}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") event.stopPropagation();
                      }}
                      onClick={(event) => {
                        remove(item);
                        if (event.detail === 0) inputRef.current?.focus();
                      }}
                    >
                      <XIcon />
                    </Button>
                  </Badge>
                );
              })}
              <Command.Input
                ref={inputRef}
                className="m-0 min-w-24 flex-1 border-0 bg-transparent p-0 text-sm text-foreground shadow-none outline-none placeholder:text-muted-foreground"
                disabled={disabled}
                placeholder={chips.length === 0 ? placeholder : ""}
                value={query}
                onValueChange={(next) => {
                  setQuery(next);
                  setMoved(false);
                  setOpen(true);
                }}
                onClick={() => setOpen(true)}
                onFocus={() => setOpen(true)}
                onKeyDown={onKeyDown}
              />
            </div>
            {icon ? <span className="absolute right-2 flex text-muted-foreground">{icon}</span> : null}
          </div>
        </PopoverAnchor>
        {open && !disabled ? (
          <PopoverContentInPlace
            align="start"
            sideOffset={2}
            className="z-50 w-(--radix-popover-trigger-width) min-w-48 rounded-md border bg-popover shadow-md"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              setMoved(false);
            }}
            onPointerMove={() => setMoved(true)}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onEscapeKeyDown={(event) => event.stopPropagation()}
            onPointerDownOutside={keepOpenInside}
            onFocusOutside={keepOpenInside}
            onMouseDown={(event) => event.preventDefault()}
          >
            <Command.List className="max-h-[min(15rem,calc(var(--radix-popover-content-available-height,15rem)-0.5rem))] overflow-y-auto p-1">
              {renderMatches("top")}
              {canCreate ? (
                <Command.Item className={itemClass} value={`create:${candidate}`} onSelect={() => choose(candidate)}>
                  <PlusIcon />
                  <span className="min-w-0 truncate">
                    {createLabel} “{candidate}”
                  </span>
                </Command.Item>
              ) : null}
              {renderMatches("inside")}
              {renderMatches("chosen")}
              {problem || (matches.length === 0 && !canCreate) ? (
                <div className="px-2 py-3 text-sm text-muted-foreground">{problem ?? emptyText}</div>
              ) : null}
            </Command.List>
          </PopoverContentInPlace>
        ) : null}
      </Popover>
    </Command>
  );
}
