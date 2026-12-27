import { Command } from "cmdk";
import { ArrowLeft, Check, FileText, Funnel, Link, Plus, Tag, X } from "lucide-react";
import { useRef, useState, type ReactElement } from "react";

import { stringifyTwList } from "../shared-tags";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from "../components/ui/dialog";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import type { Tile } from "./dashboard-core";
import { tagTile, type TileChoices } from "./tile-choices";

export interface AddTileProps {
  /** Cards from plugins and notes that are not on this dashboard yet. */
  cards: Array<{ title: string; caption: string }>;
  /** Read when the dialog opens. */
  choices: () => TileChoices;
  add: (tile: Tile, name: string) => void;
}

const KINDS = {
  tag: { icon: Tag, label: "Notes with a tag", hint: "Search tags", empty: "No tag matches." },
  filter: { icon: Funnel, label: "Recent, all or untagged notes", hint: "Search lists", empty: "No list matches." },
  note: { icon: FileText, label: "One note", hint: "Search notes", empty: "No note matches." },
  links: { icon: Link, label: "Links", hint: "Search notes or paste a web address", empty: "No note matches." },
} as const;
type Kind = keyof typeof KINDS;

const ROW =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-md border-0 bg-transparent px-2 py-2 text-left text-sm text-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground pointer-coarse:min-h-11 [&_svg]:shrink-0";
const MAX_ROWS = 50;

interface PickerProps {
  kind: Kind;
  choices: TileChoices;
  add: AddTileProps["add"];
  /** The picked links or tags. */
  picks: string[];
  setPicks: (picks: string[]) => void;
}

function Picker({ kind, choices, add, picks, setPicks }: PickerProps) {
  const [query, setQuery] = useState("");
  const [match, setMatch] = useState<"all" | "any">("all");
  const search = useRef<HTMLInputElement>(null);
  const isMany = kind === "links" || kind === "tag";
  const { hint } = KINDS[kind];
  const empty =
    kind === "tag" && choices.tags.length === 0 ? "No tags yet. Add a tag to a note first." : KINDS[kind].empty;
  const typed = query.trim();
  const isFull = /^https?:\/\/\S+$/i.test(typed);
  const isAddress = kind === "links" && (isFull || /^([\w-]+\.)+[a-z]{2,}([/?#:]\S*)?$/i.test(typed));
  const address = isFull ? typed : `https://${typed}`;
  // A full address counts without choosing it first. "example.com" could also be a search for a note.
  const picked = isAddress && isFull && !picks.includes(address) ? [...picks, address] : picks;
  const rows = {
    tag: choices.tags.map((title) => ({ label: title, tile: {} })),
    filter: choices.filters,
    note: choices.notes.map((title) => ({ label: title, tile: { note: title } })),
    links: [...new Set([...picks, ...choices.notes])].map((title) => ({ label: title, tile: {} })),
  }[kind].filter(({ label }) => label.toLowerCase().includes(typed.toLowerCase()));

  const toggle = (pick: string) =>
    setPicks(picks.includes(pick) ? picks.filter((other) => other !== pick) : [...picks, pick]);
  // Picks that the search does not match stay in view.
  const unmatched = picks.filter((pick) => !rows.some(({ label }) => label === pick));
  return (
    <>
      <Command shouldFilter={false} label={KINDS[kind].label} className="flex min-h-0 flex-1 flex-col">
        <Command.Input
          ref={search}
          autoFocus
          value={query}
          onValueChange={setQuery}
          placeholder={hint}
          className="h-10 w-full shrink-0 rounded-md border border-input bg-transparent px-3 text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring md:text-sm"
        />
        {/* Not Command.Items: cmdk selects the first one after a search, and Enter would untick it. */}
        {typed && unmatched.length > 0 && (
          <div className="-mx-1 mt-1 max-h-[20vh] shrink-0 overflow-y-auto p-1">
            {unmatched.map((pick) => (
              <button
                key={pick}
                type="button"
                aria-pressed
                className={ROW}
                // cmdk would take Enter for the highlighted match.
                onKeyDown={(event) => event.key === "Enter" && event.stopPropagation()}
                onClick={() => {
                  toggle(pick);
                  search.current?.focus();
                }}
              >
                <Check aria-hidden />
                <span className="truncate">{pick}</span>
              </button>
            ))}
          </div>
        )}
        <Command.List className="mt-2 max-h-[40vh] overflow-y-auto">
          {isAddress && !picks.includes(address) && (
            <Command.Item
              className={ROW}
              onSelect={() => {
                toggle(address);
                setQuery("");
              }}
            >
              <Plus aria-hidden /> <span className="truncate">Add {address}</span>
            </Command.Item>
          )}
          {rows.slice(0, MAX_ROWS).map(({ label, tile }, index) => (
            <Command.Item
              key={`${index} ${label}`}
              value={`${index} ${label}`}
              className={ROW}
              onSelect={() => (isMany ? toggle(label) : add(tile, label))}
            >
              {isMany && <Check aria-hidden className={picks.includes(label) ? "" : "invisible"} />}
              <span className="truncate">{label}</span>
            </Command.Item>
          ))}
          {rows.length > MAX_ROWS && (
            <p className="px-2 text-xs text-muted-foreground">Type to search {rows.length - MAX_ROWS} more.</p>
          )}
          {rows.length === 0 && !isAddress && <p className="px-2 text-sm text-muted-foreground">{empty}</p>}
        </Command.List>
      </Command>
      {kind === "links" && (
        <DialogFooter className="mt-2 after:h-4">
          <Button
            className="justify-center"
            disabled={picked.length === 0}
            onClick={() => add({ links: stringifyTwList(picked), title: "Links" }, "Links")}
          >
            {picked.length < 2 ? "Add link" : `Add ${picked.length} links`}
          </Button>
        </DialogFooter>
      )}
      {kind === "tag" && (
        <DialogFooter className="mt-2 flex-col after:h-4">
          {picks.length > 1 && (
            <NativeSelect
              aria-label="Notes to list"
              value={match}
              onChange={(event) => setMatch(event.target.value as typeof match)}
            >
              <NativeSelectOption value="all">Notes with all {picks.length} tags</NativeSelectOption>
              <NativeSelectOption value="any">Notes with any of them</NativeSelectOption>
            </NativeSelect>
          )}
          <Button
            className="justify-center"
            disabled={picks.length === 0}
            onClick={() => {
              const tile = tagTile(picks, match);
              add(tile, tile.title!);
            }}
          >
            Add tile
          </Button>
        </DialogFooter>
      )}
    </>
  );
}

function AddTileBody({ cards, choices, add }: AddTileProps): ReactElement {
  const [kind, setKind] = useState<Kind>();
  // Kept here, so that Back does not lose them.
  const [picks, setPicks] = useState<{ [kind in Kind]?: string[] }>({});
  const [read] = useState(choices);
  return (
    <>
      <div className="flex items-center gap-2">
        {kind && (
          <Button variant="ghost" aria-label="Back" title="Back" size="icon" onClick={() => setKind(undefined)}>
            <ArrowLeft aria-hidden />
          </Button>
        )}
        <DialogTitle>{kind ? KINDS[kind].label : "Add tile"}</DialogTitle>
        <DialogClose asChild>
          <Button variant="ghost" size="icon" aria-label="Close" title="Close" className="ml-auto">
            <X aria-hidden />
          </Button>
        </DialogClose>
      </div>
      <DialogDescription className="sr-only">Choose what the tile shows.</DialogDescription>
      {kind ? (
        <Picker
          key={kind}
          kind={kind}
          choices={read}
          add={add}
          picks={picks[kind] ?? []}
          setPicks={(next) => setPicks({ ...picks, [kind]: next })}
        />
      ) : (
        <DialogBody>
          {Object.entries(KINDS).map(([name, { icon: Icon, label }], index) => (
            // The first choice takes the focus, not the Close button before it.
            <button
              key={name}
              autoFocus={index === 0}
              type="button"
              className={ROW}
              onClick={() => setKind(name as Kind)}
            >
              <Icon aria-hidden /> {label}
            </button>
          ))}
          {cards.length > 0 && <p className="mt-3 mb-1 px-2 text-xs text-muted-foreground">From your plugins</p>}
          {cards.map(({ title, caption }) => (
            <button key={title} type="button" className={ROW} onClick={() => add({ show: title }, caption)}>
              <Plus aria-hidden /> {caption}
            </button>
          ))}
        </DialogBody>
      )}
    </>
  );
}

/** A button that opens the "Add tile" dialog. */
export function AddTile({ add, ...props }: AddTileProps): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button data-tool="no-tiles">
          <Plus aria-hidden /> Add tile
        </Button>
      </DialogTrigger>
      <DialogContent className="gap-3 p-4 sm:max-w-md">
        <AddTileBody
          {...props}
          add={(tile, name) => {
            setOpen(false);
            add(tile, name);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
