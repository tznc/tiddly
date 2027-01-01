import { ArrowDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import type { ConfirmPrompt } from "./babel-runner";

type Choice = "once" | "trust" | "cancel";
type Pending =
  | {
      kind: "confirm";
      prompt: ConfirmPrompt;
      resolve: (choice: Choice) => void;
    }
  | { kind: "message"; title: string; text: string };

let show: ((pending: Pending | null) => void) | null = null;

// The run buttons stay off until the end of the code was on screen, so that no command hides below the box.
// An IntersectionObserver sees every way there: any scroll, a short window, or code that fits.
const RunConfirm = ({ prompt, close }: { prompt: ConfirmPrompt; close: (choice: Choice) => void }) => {
  const [end, setEnd] = useState<HTMLSpanElement | null>(null);
  const [seen, setSeen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const statusId = useId();
  useEffect(() => {
    if (!end) return;
    const observer = new IntersectionObserver((entries) =>
      entries.some((entry) => entry.isIntersecting) ? setSeen(true) : setHidden(true),
    );
    observer.observe(end);
    return () => observer.disconnect();
  }, [end]);
  // One box height at a time, so that no line is jumped over.
  const readOn = () => {
    const code = box.current;
    if (seen || !code) return;
    if (code.scrollTop + code.clientHeight >= code.scrollHeight - 1) end?.scrollIntoView({ block: "nearest" });
    else code.scrollTop += Math.max(code.clientHeight - 24, 16);
  };
  const lines = prompt.code.replace(/\n$/, "").split("\n").length;
  const locked = {
    disabled: !seen,
    "aria-describedby": seen ? undefined : statusId,
  };
  return (
    <DialogContent data-babel-dialog className="sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>Run this code block?</DialogTitle>
        <DialogDescription>
          This runs code on your computer with your permissions. Only run code you have read and trust.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3 text-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">Note</dt>
          <dd>{prompt.title}</dd>
          <dt className="text-muted-foreground">Language</dt>
          <dd>{prompt.lang}</dd>
          <dt className="text-muted-foreground">Interpreter</dt>
          <dd className="font-mono">{prompt.interpreter}</dd>
          <dt className="text-muted-foreground">Working folder</dt>
          <dd className="font-mono">{prompt.dir || "wiki folder"}</dd>
          {prompt.session && (
            <>
              <dt className="text-muted-foreground">Session</dt>
              <dd>{prompt.session}, which keeps what earlier blocks set</dd>
            </>
          )}
        </dl>
        <pre
          ref={box}
          tabIndex={0}
          role="region"
          aria-label="Code to run"
          className="max-h-64 overflow-auto rounded-md border bg-muted p-3 font-mono text-xs break-words whitespace-pre-wrap focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
        >
          {prompt.code}
          <span ref={setEnd} aria-hidden="true" className="block h-px" />
        </pre>
      </DialogBody>
      <DialogFooter>
        <div id={statusId} aria-live="polite" className="flex items-center gap-2 text-sm max-sm:order-last sm:mr-auto">
          <span className="text-muted-foreground">{lines === 1 ? "1 line" : `${lines} lines`}</span>
          {hidden && (
            // Stays after the end is reached, so that keyboard focus is not lost.
            <Button variant="ghost" aria-disabled={seen} onClick={readOn}>
              {!seen && <ArrowDown aria-hidden="true" />}
              {seen ? "End of code reached" : "More code below"}
            </Button>
          )}
        </div>
        <Button variant="ghost" onClick={() => close("cancel")}>
          Cancel
        </Button>
        <Button variant="ghost" {...locked} onClick={() => close("once")}>
          Run once
        </Button>
        <Button {...locked} onClick={() => close("trust")}>
          Trust this block
        </Button>
      </DialogFooter>
    </DialogContent>
  );
};

const BabelDialogs = () => {
  const [pending, setPending] = useState<Pending | null>(null);
  useEffect(() => {
    show = setPending;
    return () => {
      show = null;
    };
  }, []);
  const close = (choice: Choice) => {
    if (pending?.kind === "confirm") pending.resolve(choice);
    setPending(null);
  };
  return (
    <Dialog open={pending !== null} onOpenChange={(open) => !open && close("cancel")}>
      {pending?.kind === "message" && (
        <DialogContent data-babel-dialog className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{pending.title}</DialogTitle>
            <DialogDescription className="break-words whitespace-pre-wrap">{pending.text}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => close("cancel")}>OK</Button>
          </DialogFooter>
        </DialogContent>
      )}
      {pending?.kind === "confirm" && <RunConfirm key={pending.prompt.code} prompt={pending.prompt} close={close} />}
    </Dialog>
  );
};

const mount = () => {
  if (show) return;
  const container = document.createElement("div");
  container.className = "tiddly-babel-dialogs";
  document.body.appendChild(container);
  createRoot(container).render(<BabelDialogs />);
};

const whenMounted = async (): Promise<NonNullable<typeof show>> => {
  mount();
  for (let i = 0; !show && i < 50; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  if (!show) throw new Error("Code block dialog failed to open");
  return show;
};

export const confirmRun = async (prompt: ConfirmPrompt): Promise<Choice> => {
  const open = await whenMounted();
  return new Promise((resolve) => open({ kind: "confirm", prompt, resolve }));
};

export const showMessage = async (title: string, text: string) => {
  (await whenMounted())({ kind: "message", title, text });
};
