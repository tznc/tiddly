import { useEffect, useState } from "react";
import { LoaderCircleIcon, TriangleAlertIcon } from "lucide-react";

import { twGetTiddler } from "./lib/api";
import { SCAN_KINDS, type ScanFinding, type ScanKind, type ScanResult, scanResult } from "./lib/plugin-scan/findings";
import { scanPlugin } from "./lib/plugin-scan/run";

const HEADINGS: Record<ScanResult, string> = {
  warning: "Warning signs found",
  unchecked: "This plugin could not be checked",
  abilities: "Can do these things:",
  none: "No warning signs found",
};
/** Kinds whose detail names a site or a reason that helps the person decide. */
const NAMED = new Set<ScanKind>(["network", "frame", "form", "script", "unchecked"]);
const MAX_NAMES = 3;

const kindsOf = (findings: ScanFinding[]) =>
  (Object.keys(SCAN_KINDS) as ScanKind[]).filter((kind) => findings.some((finding) => finding.kind === kind));

/** The sites or reasons that findings of `kind` name, such as `a.com, b.com and 2 more`. */
const namesOf = (findings: ScanFinding[], kind: ScanKind) => {
  const names = [...new Set(findings.flatMap((finding) => (finding.kind === kind && finding.detail) || []))];
  const more = names.length > MAX_NAMES ? ` and ${names.length - MAX_NAMES} more` : "";
  return NAMED.has(kind) ? names.slice(0, MAX_NAMES).join(", ") + more : "";
};

const Reasons = ({ lead, kinds, findings }: { lead?: string; kinds: ScanKind[]; findings: ScanFinding[] }) =>
  kinds.length === 0 ? null : (
    <>
      {lead && <p className="m-0">{lead}</p>}
      <ul className="m-0 list-disc space-y-1 pl-5">
        {kinds.map((kind) => {
          const names = namesOf(findings, kind);
          return (
            <li key={kind} className="break-words">
              {SCAN_KINDS[kind].text}
              {names && ` (${names})`}
            </li>
          );
        })}
      </ul>
    </>
  );

/** What the check found, in plain words. `findings` is null while the check runs. */
export const PluginScanResult = ({ findings }: { findings: ScanFinding[] | null }) => {
  if (!findings)
    return (
      <p role="status" className="m-0 flex items-center gap-2 text-muted-foreground">
        <LoaderCircleIcon aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
        Checking this plugin
      </p>
    );
  const result = scanResult(findings);
  const kinds = kindsOf(findings);
  const serious = result === "warning" ? kinds.filter((kind) => SCAN_KINDS[kind].serious) : [];
  const others = kinds.filter((kind) => !SCAN_KINDS[kind].serious);
  const reason = result === "unchecked" && namesOf(findings, "unchecked");
  const isSerious = result === "warning" || result === "unchecked";
  return (
    <section role="status" className="flex flex-col gap-2">
      <h4 className={`flex items-center gap-2 font-medium ${isSerious ? "text-destructive" : ""}`}>
        {isSerious && <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />}
        {HEADINGS[result]}
      </h4>
      {reason && <p className="m-0">Reason: {reason}.</p>}
      <Reasons lead="This plugin can:" kinds={serious} findings={findings} />
      <Reasons
        lead={{ warning: "It can also:", unchecked: "This plugin can:", abilities: "", none: "" }[result]}
        kinds={others}
        findings={findings}
      />
      <p className="m-0 text-xs text-muted-foreground">This check can miss things.</p>
    </section>
  );
};

/** Where in the plugin's code each finding is. */
export const PluginScanPlaces = ({ findings }: { findings: ScanFinding[] }) =>
  kindsOf(findings).map((kind) => (
    <section key={kind} className="flex flex-col gap-1">
      <h4 className="text-xs font-medium text-muted-foreground">{SCAN_KINDS[kind].text}</h4>
      <ul className="m-0 max-h-32 list-none space-y-1 overflow-y-auto rounded-md border border-border bg-muted/50 p-2 text-xs">
        {findings
          .filter((finding) => finding.kind === kind)
          .map(({ tiddler, line, excerpt, detail }) => (
            <li key={`${tiddler}\n${line}\n${detail ?? excerpt}`} className="break-all">
              {tiddler}, line {line}
              <bdi className="block font-mono text-muted-foreground">{excerpt || detail}</bdi>
            </li>
          ))}
      </ul>
    </section>
  ));

/** One line about the check of a plugin that waits for review, for a list of plugins. */
export const PluginScanStatus = ({ title }: { title: string }) => {
  const [findings, setFindings] = useState<ScanFinding[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    twGetTiddler(title)
      .then(scanPlugin)
      .catch((err): ScanFinding[] => {
        console.error("[tiddly] failed to read a plugin to check it", err);
        return [{ kind: "unchecked", tiddler: title, line: 1, excerpt: "" }];
      })
      .then((next) => !cancelled && setFindings(next));
    return () => {
      cancelled = true;
    };
  }, [title]);
  if (!findings) return <p className="text-xs text-muted-foreground">Checking this plugin</p>;
  const result = scanResult(findings);
  const count = kindsOf(findings).length;
  const isSerious = result === "warning" || result === "unchecked";
  return (
    <p className={`flex items-center gap-1 text-xs ${isSerious ? "text-destructive" : "text-muted-foreground"}`}>
      {isSerious && <TriangleAlertIcon aria-hidden className="size-3 shrink-0" />}
      {result === "abilities" ? `Can do ${count} ${count === 1 ? "thing" : "things"}` : HEADINGS[result]}
    </p>
  );
};
