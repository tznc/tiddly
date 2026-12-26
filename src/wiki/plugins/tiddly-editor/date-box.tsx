/** The box of /schedule and /deadline: Set writes the date field of the note, Clear removes it. */
import { type Editor as TiptapEditor } from "@tiptap/core";
import { useEffect, useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "../components/ui/popover";
import { toFloating } from "../tiddly-org/todo-actions";
import { runOrgCommand } from "./org-commands";

declare const $tw: { wiki: { getTiddler(title: string): { fields: Record<string, unknown> } | undefined } };

declare module "@tiptap/core" {
  interface EditorEvents {
    dateBox: "scheduled" | "deadline";
  }
}

export function DateBox({ editor, tiddlerTitle }: { editor: TiptapEditor; tiddlerTitle: string }) {
  const [field, setField] = useState<"scheduled" | "deadline" | null>(null);
  useEffect(() => {
    editor.on("dateBox", setField);
    return () => void editor.off("dateBox", setField);
  }, [editor]);
  // A click in the app around the wiki's frame is outside too, and Popover does not hear it.
  useEffect(() => {
    if (!field || window.parent === window) return;
    const shell = window.parent.document;
    const close = () => setField(null);
    shell.addEventListener("pointerdown", close, true);
    return () => shell.removeEventListener("pointerdown", close, true);
  }, [field]);
  if (!field) return null;

  const heading = field === "deadline" ? "Deadline" : "Schedule";
  const current = /^\d{4}-\d{2}-\d{2}/.exec(String($tw.wiki.getTiddler(tiddlerTitle)?.fields[field] ?? ""));
  const caret = {
    contextElement: editor.view.dom,
    getBoundingClientRect: () => {
      const { left, top, bottom } = editor.view.coordsAtPos(editor.state.selection.from);
      return new DOMRect(left, top, 0, bottom - top);
    },
  };
  const close = (date: string) => {
    runOrgCommand(tiddlerTitle, field, date);
    setField(null);
    editor.commands.focus();
  };

  return (
    <Popover onOpenChange={() => setField(null)} open>
      <PopoverAnchor virtualRef={{ current: caret }} />
      <PopoverContent
        aria-label={heading}
        className="w-60"
        collisionPadding={8}
        // After a click outside, the focus stays where the click put it.
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={() => editor.commands.focus()}
      >
        <form
          className="flex flex-col gap-2"
          key={field}
          onSubmit={(event) => {
            event.preventDefault();
            close((event.currentTarget.elements.namedItem("date") as HTMLInputElement).value);
          }}
        >
          <h2 className="m-0 text-sm font-semibold text-foreground">{heading}</h2>
          <Input
            aria-label={field === "deadline" ? "Deadline date" : "Scheduled date"}
            defaultValue={current?.[0] ?? toFloating(new Date()).slice(0, 10)}
            name="date"
            type="date"
          />
          <div className="flex justify-end gap-2">
            <Button onClick={() => close("")} type="button">
              Clear
            </Button>
            <Button
              className="border-primary bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
              type="submit"
            >
              Set
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
