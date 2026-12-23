import { Command } from "cmdk";
import { SearchIcon } from "lucide-react";
import { useState, type ReactElement } from "react";

import type { GraphNetworkLite } from "./graph";
import { describeNode, type GraphModel, type GraphModelNode } from "./graph-layout";

const RESULTS = 8;

/** Names that start with the query first, then the most linked. */
export const findNodes = (model: GraphModel, query: string): GraphModelNode[] => {
  const wanted = query.trim().toLowerCase();
  const starts = (node: GraphModelNode): number => Number(node.id.toLowerCase().startsWith(wanted));
  return model.nodes
    .filter((node) => node.id.toLowerCase().includes(wanted))
    .sort((a, b) => starts(b) - starts(a) || b.degree - a.degree || a.id.localeCompare(b.id))
    .slice(0, RESULTS);
};

/** Reaches every node by name: the way in for a keyboard or a screen reader, and for a crowded graph. */
export function FindNote({
  network,
  model,
  onPick,
}: {
  network: GraphNetworkLite;
  model: GraphModel;
  onPick: (id: string) => void;
}): ReactElement {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const found = open ? findNodes(model, query) : [];

  return (
    <Command
      label="Find a note"
      shouldFilter={false}
      className="relative w-56 max-md:w-full"
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setOpen(false)}
      onKeyDown={(event) => event.key === "Escape" && setOpen(false)}
    >
      <div className="flex h-8 items-center gap-2 rounded-md border border-border bg-card px-2.5 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/40 pointer-coarse:h-11">
        <SearchIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <Command.Input
          value={query}
          placeholder="Find a note"
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onValueChange={(value) => {
            setQuery(value);
            setOpen(true);
          }}
          className="w-full min-w-0 border-0 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground pointer-coarse:text-base"
        />
      </div>
      <Command.List
        hidden={!open}
        className="absolute inset-x-0 top-full z-10 mt-1 max-h-80 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-lg"
      >
        <Command.Empty className="px-2 py-1.5 text-[13px] text-muted-foreground">No note by that name</Command.Empty>
        {found.map((node) => (
          <Command.Item
            key={node.id}
            value={node.id}
            // Keeps the focus in the box, so a click does not close the list before it lands.
            onMouseDown={(event) => event.preventDefault()}
            onSelect={() => {
              setQuery("");
              setOpen(false);
              onPick(node.id);
            }}
            className="cursor-pointer rounded-sm px-2 py-1.5 text-[13px] data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground pointer-coarse:py-2.5"
          >
            <span className="block truncate">{node.id}</span>
            <span className="block truncate text-xs text-muted-foreground">{describeNode(network, node.id)}</span>
          </Command.Item>
        ))}
      </Command.List>
    </Command>
  );
}
