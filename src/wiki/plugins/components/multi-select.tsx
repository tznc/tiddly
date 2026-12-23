import { CheckIcon, ChevronsUpDown } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Command } from "cmdk";

import { cn } from "../lib/utils";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

export type MultiSelectOption = {
  label: string;
  value: string;
};

type MultiSelectProps = {
  options: MultiSelectOption[];
  onValueChange: (value: string[]) => void;
  defaultValue?: string[];
  placeholder?: string;
  maxCount?: number;
  className?: string;
};

export function MultiSelect({
  options,
  onValueChange,
  defaultValue = [],
  placeholder = "Select options",
  maxCount = 3,
  className,
}: MultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>(defaultValue);
  const [query, setQuery] = useState("");

  useEffect(() => {
    setSelected(defaultValue);
  }, [defaultValue]);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => opt.label.toLowerCase().includes(q));
  }, [options, query]);
  const normalizedSelected = useMemo(() => new Set(selected.map((item) => item.toLowerCase())), [selected]);
  const canCreate = useMemo(() => {
    const candidate = query.trim();
    if (!candidate) return false;
    const lower = candidate.toLowerCase();
    const existsInOptions = options.some(
      (opt) => opt.label.toLowerCase() === lower || opt.value.toLowerCase() === lower,
    );
    const alreadySelected = normalizedSelected.has(lower);
    return !existsInOptions && !alreadySelected;
  }, [normalizedSelected, options, query]);

  function update(next: string[]) {
    setSelected(next);
    onValueChange(next);
  }

  function toggle(value: string) {
    if (selectedSet.has(value)) {
      update(selected.filter((item) => item !== value));
      return;
    }
    update([...selected, value]);
  }
  function createFromQuery() {
    const candidate = query.trim();
    if (!candidate) return;
    if (!selectedSet.has(candidate)) {
      update([...selected, candidate]);
    }
    setQuery("");
  }

  const selectedOptions = options.filter((option) => selectedSet.has(option.value));
  const visible = selectedOptions.slice(0, maxCount);
  const overflow = selectedOptions.length - visible.length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button className={cn("h-auto min-h-9 w-full justify-between", className)} type="button">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            {selectedOptions.length === 0 ? (
              <span className="text-sm text-muted-foreground">{placeholder}</span>
            ) : (
              <>
                {visible.map((item) => (
                  <Badge className="max-w-[180px] truncate" key={item.value}>
                    {item.label}
                  </Badge>
                ))}
                {overflow > 0 ? <Badge>+{overflow}</Badge> : null}
              </>
            )}
          </div>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-70" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[300px] p-0">
        <Command className="w-full overflow-hidden rounded-md bg-popover">
          <Command.Input
            className="h-9 w-full border-b border-border bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground"
            autoFocus
            onValueChange={setQuery}
            placeholder="Search tags..."
            value={query}
          />
          <Command.List className="max-h-60 overflow-y-auto p-1">
            {canCreate ? (
              <Command.Item
                className="flex cursor-pointer items-center justify-between rounded-sm px-2 py-1.5 text-sm text-foreground data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground"
                onSelect={createFromQuery}
                value={query.trim()}
              >
                <span>Create tag “{query.trim()}”</span>
              </Command.Item>
            ) : null}
            {filtered.map((option) => (
              <Command.Item
                className="flex cursor-pointer items-center justify-between rounded-sm px-2 py-1.5 text-sm text-foreground data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground"
                key={option.value}
                onSelect={() => toggle(option.value)}
                value={option.label}
              >
                <span>{option.label}</span>
                {selectedSet.has(option.value) ? (
                  <span className="opacity-80">
                    <CheckIcon size={14} />
                  </span>
                ) : null}
              </Command.Item>
            ))}
            {filtered.length === 0 && !canCreate ? (
              <div className="px-2 py-3 text-sm text-muted-foreground">No results found.</div>
            ) : null}
          </Command.List>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
