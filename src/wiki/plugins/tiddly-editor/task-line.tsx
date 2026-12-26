import type { MouseEvent } from "react";

import { Badge } from "../components/ui/badge";
import { openDatePicker, runOrgCommand } from "./org-commands";

const DATES = [
  ["deadline", "Due"],
  ["scheduled", "Scheduled"],
] as const;

const dayLabel = (value: string): string => {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

/** A note's task state, priority and dates, shown under its title. The values stay in its fields. */
export function TaskLine({ title, fields }: { title: string; fields: Record<string, unknown> }) {
  const text = (name: string) => String(fields[name] ?? "");
  const chips: { label: string; press: (event: MouseEvent<HTMLButtonElement>) => void }[] = [];
  if (text("todo")) chips.push({ label: text("todo"), press: () => runOrgCommand(title, "cycle") });
  if (text("priority")) {
    chips.push({ label: `Priority ${text("priority")}`, press: () => runOrgCommand(title, "priority") });
  }
  for (const [field, word] of DATES) {
    if (!text(field)) continue;
    chips.push({
      label: `${word} ${dayLabel(text(field))}`,
      press: ({ currentTarget }) =>
        openDatePicker(currentTarget.getBoundingClientRect(), title, field, () => currentTarget.focus()),
    });
  }
  if (chips.length === 0) return null;
  return (
    <div aria-label="Task" className="my-1 flex flex-wrap gap-x-1.5 md:gap-y-1.5" role="group">
      {chips.map(({ label, press }) => (
        <button
          className="inline-flex min-h-[44px] cursor-pointer items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-0"
          key={label}
          onClick={press}
          type="button"
        >
          <Badge>{label}</Badge>
        </button>
      ))}
    </div>
  );
}
