import { type ComponentProps, type MouseEvent, useCallback, useState } from "react";

import { Badge } from "../components/ui/badge";
import { DateBox } from "./date-box";
import { runOrgCommand } from "./org-commands";

declare const $tw: { wiki: { getTiddler(title: string): { fields: Record<string, unknown> } | undefined } };

const DATES = [
  ["deadline", "Due"],
  ["scheduled", "Scheduled"],
] as const;

const dayLabel = (value: string): string => {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
};

/** A note's task state, priority and dates, shown under its title. The values stay in its fields. */
export function TaskLine({ title, fields }: { title: string; fields: Record<string, unknown> }) {
  const [dateBox, setDateBox] = useState<Pick<ComponentProps<typeof DateBox>, "field" | "anchor" | "done"> | null>(
    null,
  );
  const closeDateBox = useCallback(() => setDateBox(null), []);
  const text = (name: string) => String(fields[name] ?? "");
  const chips: { field: string; label: string; press: (event: MouseEvent<HTMLButtonElement>) => void }[] = [];
  if (text("todo")) chips.push({ field: "todo", label: text("todo"), press: () => runOrgCommand(title, "cycle") });
  if (text("priority")) {
    chips.push({
      field: "priority",
      label: `Priority ${text("priority")}`,
      press: () => runOrgCommand(title, "priority"),
    });
  }
  for (const [field, word] of DATES) {
    if (!text(field)) continue;
    chips.push({
      field,
      label: `${word} ${dayLabel(text(field))}`,
      press: ({ currentTarget }) => {
        const next = currentTarget.nextElementSibling as HTMLElement | null;
        const heading = currentTarget.closest(".tc-tiddler-frame")?.querySelector<HTMLElement>(".tc-title");
        const done = () => {
          // Clear removes this chip, so the focus moves on.
          if ($tw.wiki.getTiddler(title)?.fields[field]) currentTarget.focus();
          else (next ?? heading)?.focus();
        };
        setDateBox({ field, anchor: currentTarget, done });
      },
    });
  }
  if (chips.length === 0) return null;
  return (
    <div aria-label="Task" className="my-1 flex flex-wrap gap-x-1.5 md:gap-y-1.5" role="group">
      {chips.map(({ field, label, press }) => (
        <button
          className="inline-flex min-h-[44px] cursor-pointer items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-0"
          key={field}
          onClick={press}
          type="button"
        >
          <Badge>{label}</Badge>
        </button>
      ))}
      {dateBox && <DateBox {...dateBox} close={closeDateBox} key={dateBox.field} title={title} />}
    </div>
  );
}
