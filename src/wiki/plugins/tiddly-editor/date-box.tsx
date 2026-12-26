/** The box of /schedule, /deadline and the dates under a title: Set writes the date field of the note, Clear removes it. */
import { type Editor as TiptapEditor } from "@tiptap/core";
import { useCallback, useEffect, useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "../components/ui/popover";
import { toFloating } from "../tiddly-org/todo-actions";
import { runOrgCommand } from "./org-commands";

declare const $tw: { wiki: { getTiddler(title: string): { fields: Record<string, unknown> } | undefined } };

declare module "@tiptap/core" {
  interface EditorEvents {
    dateBox: DateField;
  }
}

type DateField = "scheduled" | "deadline";

interface DateBoxProps {
  title: string;
  field: DateField;
  /** What the box opens at. */
  anchor: { getBoundingClientRect(): DOMRect };
  close: () => void;
  /** Returns the focus after a button or Escape. */
  done: () => void;
}

export function DateBox({ title, field, anchor, close, done }: DateBoxProps) {
  // A click in the app around the wiki's frame is outside too, and Popover does not hear it.
  useEffect(() => {
    if (window.parent === window) return;
    const shell = window.parent.document;
    shell.addEventListener("pointerdown", close, true);
    return () => shell.removeEventListener("pointerdown", close, true);
  }, [close]);

  const heading = field === "deadline" ? "Deadline" : "Schedule";
  const current = /^\d{4}-\d{2}-\d{2}/.exec(String($tw.wiki.getTiddler(title)?.fields[field] ?? ""));
  const save = (date: string) => {
    runOrgCommand(title, field, date);
    close();
    done();
  };

  return (
    <Popover onOpenChange={close} open>
      <PopoverAnchor virtualRef={{ current: anchor }} />
      <PopoverContent
        aria-label={heading}
        className="w-60"
        collisionPadding={8}
        // After a click outside, the focus stays where the click put it.
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={done}
      >
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            save((event.currentTarget.elements.namedItem("date") as HTMLInputElement).value);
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
            <Button onClick={() => save("")} type="button">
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

/** Opens the box at the caret for the slash commands. */
export function EditorDateBox({ editor, tiddlerTitle }: { editor: TiptapEditor; tiddlerTitle: string }) {
  const [field, setField] = useState<DateField | null>(null);
  useEffect(() => {
    editor.on("dateBox", setField);
    return () => void editor.off("dateBox", setField);
  }, [editor]);
  const close = useCallback(() => setField(null), []);
  if (!field) return null;
  const caret = {
    contextElement: editor.view.dom,
    getBoundingClientRect: () => {
      const { left, top, bottom } = editor.view.coordsAtPos(editor.state.selection.from);
      return new DOMRect(left, top, 0, bottom - top);
    },
  };
  return (
    <DateBox
      anchor={caret}
      close={close}
      done={() => editor.commands.focus()}
      field={field}
      key={field}
      title={tiddlerTitle}
    />
  );
}
