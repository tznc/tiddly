import { useEffect, useState } from "react";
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
    <Dialog
      open={pending !== null}
      onOpenChange={(open) => !open && close("cancel")}
    >
      {pending?.kind === "message" && (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{pending.title}</DialogTitle>
            <DialogDescription>{pending.text}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => close("cancel")}>OK</Button>
          </DialogFooter>
        </DialogContent>
      )}
      {pending?.kind === "confirm" && (
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Run this code block?</DialogTitle>
            <DialogDescription>
              This runs code on your computer with your permissions. Only run
              code you have read and trust.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3 pt-3 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="text-muted-foreground">Tiddler</dt>
              <dd>{pending.prompt.title}</dd>
              <dt className="text-muted-foreground">Language</dt>
              <dd>{pending.prompt.lang}</dd>
              <dt className="text-muted-foreground">Interpreter</dt>
              <dd className="font-mono">{pending.prompt.interpreter}</dd>
              <dt className="text-muted-foreground">Working folder</dt>
              <dd className="font-mono">
                {pending.prompt.dir || "wiki folder"}
              </dd>
            </dl>
            <pre className="max-h-64 overflow-auto rounded-md border bg-muted p-3 font-mono text-xs whitespace-pre-wrap">
              {pending.prompt.code}
            </pre>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => close("cancel")}>
              Cancel
            </Button>
            <Button variant="ghost" onClick={() => close("once")}>
              Run once
            </Button>
            <Button onClick={() => close("trust")}>Trust this block</Button>
          </DialogFooter>
        </DialogContent>
      )}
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
  for (let i = 0; !show && i < 50; i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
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
