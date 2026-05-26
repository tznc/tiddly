export type InspectorTimestamp = {
  display: string;
  full: string;
};

function parseCompactTwTimestamp(raw: string): Date | null {
  if (!/^\d{12,}$/.test(raw)) return null;
  const year = Number(raw.slice(0, 4));
  const month = Number(raw.slice(4, 6)) - 1;
  const day = Number(raw.slice(6, 8));
  const hour = Number(raw.slice(8, 10));
  const minute = Number(raw.slice(10, 12));
  const second = raw.length >= 14 ? Number(raw.slice(12, 14)) : 0;
  const date = new Date(year, month, day, hour, minute, second);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parseTimestamp(raw: string): Date | null {
  const compact = parseCompactTwTimestamp(raw);
  if (compact) return compact;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatRelative(date: Date): string {
  const diffMs = date.getTime() - Date.now();
  const absMs = Math.abs(diffMs);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (absMs < 60_000) return rtf.format(Math.round(diffMs / 1_000), "second");
  if (absMs < 3_600_000) return rtf.format(Math.round(diffMs / 60_000), "minute");
  if (absMs < 86_400_000) return rtf.format(Math.round(diffMs / 3_600_000), "hour");
  if (absMs < 2_592_000_000) return rtf.format(Math.round(diffMs / 86_400_000), "day");
  if (absMs < 31_536_000_000) return rtf.format(Math.round(diffMs / 2_592_000_000), "month");
  return rtf.format(Math.round(diffMs / 31_536_000_000), "year");
}

function formatShortDate(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export const formatInspectorTimestamp = (value: unknown): InspectorTimestamp => {
  const raw = typeof value === "string" ? value.trim() : String(value ?? "").trim();
  const fallback = raw || "—";
  const parsed = parseTimestamp(raw);
  if (!parsed) return { display: fallback, full: fallback };
  return {
    display: `${formatRelative(parsed)} · ${formatShortDate(parsed)}`,
    full: fallback,
  };
};
