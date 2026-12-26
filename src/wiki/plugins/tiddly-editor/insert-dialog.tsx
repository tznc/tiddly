/** The dialog of the Link, Image and Embed commands: `window.prompt` answers null at once in the macOS app. */
import { type Editor as TiptapEditor, getMarkRange, type Range } from "@tiptap/core";
import { Command } from "cmdk";
import { type FormEvent, useEffect, useState } from "react";

import { Button } from "../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogTitle } from "../components/ui/dialog";
import { Field, FieldError, FieldLabel } from "../components/ui/field";
import { Input } from "../components/ui/input";
import { rankItems } from "./citation-picker";
import { drawingEmbedContent } from "./drawing";
import { chain } from "./Editor";

declare const $tw: { wiki: { filterTiddlers(filter: string): string[]; tiddlerExists(title: string): boolean } };

declare module "@tiptap/core" {
  interface EditorEvents {
    insertDialog: InsertKind;
  }
}

type InsertKind = "link" | "image" | "embed";
type FormProps = { editor: TiptapEditor; onClose: () => void };

const TOUCH_HEIGHT = "min-h-[44px] sm:min-h-9";

/** The command that opens the dialog. The slash menu passes the `range` it was typed in, which goes away first. */
export function askFor(kind: InsertKind) {
  return (editor: TiptapEditor, range?: Range): void => {
    if (range) chain(editor).deleteRange(range).run();
    editor.emit("insertDialog", kind);
  };
}

const isWikitext = (editor: TiptapEditor): boolean => Boolean(editor.schema.nodes.transcludeBlock);

/** What Link changes: the whole link around the cursor, or else the selected text. */
function linkTarget({ state: { doc, schema, selection } }: TiptapEditor) {
  const type = schema.marks.link;
  const link = getMarkRange(selection.$from, type);
  if (link && link.from <= selection.from && link.to >= selection.to) {
    const href = String(doc.nodeAt(link.from)?.marks.find((mark) => mark.type === type)?.attrs.href ?? "");
    return { ...link, href, text: doc.textBetween(link.from, link.to) };
  }
  const text = doc.textBetween(selection.from, selection.to, " ");
  // A selected image or embed stays: the link goes after it.
  return { from: text.trim() ? selection.from : selection.to, to: selection.to, href: "", text };
}

function insertLink(editor: TiptapEditor, href: string, text: string): void {
  const { from, to, text: oldText } = linkTarget(editor);
  const steps = chain(editor).focus();
  if (from < to && (text === oldText || !oldText)) {
    // Without old text, the link holds an image, which stays. The editor cannot link code, so code becomes text.
    steps.setTextSelection({ from, to }).unsetCode().setLink({ href }).setTextSelection(to);
  } else {
    const link = { type: "text", text: text.trim() ? text : href, marks: [{ type: "link", attrs: { href } }] };
    steps.insertContentAt({ from, to }, link);
  }
  // What is typed next is not part of the link.
  steps.unsetMark("link").run();
}

function insertEmbed(editor: TiptapEditor, title: string): void {
  const { schema, selection } = editor.state;
  // Tables, and in wikitext also lists and quotes, are saved as lines of text and would lose an embed block.
  const asText = editor.isActive("table") || (isWikitext(editor) && selection.$to.depth > 1);
  const embed = asText ? { type: "text", text: `{{${title}}}` } : drawingEmbedContent(schema.nodes, title);
  chain(editor).focus().insertContentAt(selection.to, embed).run();
}

/** The address as the note can save it: `example.com` is a website, unless a note has that name. */
function toHref(editor: TiptapEditor, isLink: boolean, address: string): string {
  const isWebsite = isLink && /^([\w-]+\.)+[a-z]{2,}([/?#]|$)/i.test(address) && !$tw.wiki.tiddlerExists(address);
  const reserved = isWikitext(editor) ? /[[\]|]/g : /\s/g;
  return `${isWebsite ? "https://" : ""}${address}`.replace(reserved, (character) => encodeURIComponent(character));
}

function AddressForm({ editor, isLink, onClose }: FormProps & { isLink: boolean }) {
  const [target] = useState(() => (isLink ? linkTarget(editor) : { href: "", text: "" }));
  const [error, setError] = useState({ name: "", message: "" });
  const unlink = () =>
    chain(editor).focus().extendMarkRange("link").unsetLink().setTextSelection(editor.state.selection).run();
  const [textLabel, textHint] = isLink ? ["Text", "Same as the address"] : ["Description", "What the image shows"];
  const title = target.href ? "Edit link" : isLink ? "Add link" : "Add image";

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = (name: string) => event.currentTarget.elements.namedItem(name) as HTMLInputElement;
    const fail = (name: string, message: string) => {
      setError({ name, message });
      input(name).focus();
    };
    const address = input("address").value.trim();
    const text = input("text").value;
    if (editor.isActive("codeBlock")) return fail("address", "A code block cannot hold links or images.");
    if (!address) return fail("address", "Enter an address.");
    // The editor's own check for links, which refuses `javascript:`.
    const link = editor.extensionManager.extensions.find(({ name }) => name === "link")?.options;
    if (!link?.isAllowedUri(address, link)) return fail("address", "Use an address that starts with https://.");
    if (isWikitext(editor) && /[[\]|]/.test(text)) return fail("text", "Leave out the characters [ ] and |.");
    const isNote = isLink && !isWikitext(editor) && $tw.wiki.tiddlerExists(address);
    const changed = isNote ? `#${encodeURIComponent(address)}` : toHref(editor, isLink, address);
    const href = address === target.href ? address : changed;
    onClose();
    // Without a text, a link to a note shows the note's title, not its "#" address.
    if (isLink) return insertLink(editor, href, text || (isNote ? address : ""));
    const image = { type: "image", attrs: { src: href, alt: text.trim() } };
    chain(editor).focus().insertContentAt(editor.state.selection.to, image).run();
  };

  const field = (name: string, label: string, value: string, placeholder: string) => (
    <Field data-invalid={error.name === name}>
      <FieldLabel htmlFor={`tiddly-insert-${name}`}>{label}</FieldLabel>
      <Input
        aria-invalid={error.name === name}
        className={TOUCH_HEIGHT}
        defaultValue={value}
        id={`tiddly-insert-${name}`}
        name={name}
        placeholder={placeholder}
      />
      <FieldError>{error.name === name ? error.message : null}</FieldError>
    </Field>
  );

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <DialogTitle>{title}</DialogTitle>
      {field("address", "Address", target.href, "https://example.com")}
      {field("text", textLabel, target.text, textHint)}
      <DialogFooter className="mt-0">
        {target.href ? (
          <DialogClose asChild onClick={unlink}>
            <Button className={`justify-center sm:mr-auto ${TOUCH_HEIGHT}`} type="button" variant="ghost">
              Remove link
            </Button>
          </DialogClose>
        ) : null}
        <CancelButton />
        <Button className={`justify-center ${TOUCH_HEIGHT}`} type="submit">
          {target.href ? "Save link" : title}
        </Button>
      </DialogFooter>
    </form>
  );
}

const CancelButton = () => (
  <DialogClose asChild>
    <Button className={`justify-center ${TOUCH_HEIGHT}`} type="button" variant="ghost">
      Cancel
    </Button>
  </DialogClose>
);

function EmbedForm({ editor, onClose, tiddlerTitle }: FormProps & { tiddlerTitle: string }) {
  const [query, setQuery] = useState("");
  // `{{…}}` cannot hold the title of a note with these characters, and a note cannot show itself.
  const [notes] = useState(() =>
    $tw.wiki
      .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]")
      .filter((title) => title !== tiddlerTitle && !/[{}|]|!!|##/.test(title))
      .map((id) => ({ id })),
  );
  return (
    <Command className="flex min-h-0 flex-col gap-4" label="Note title" shouldFilter={false}>
      <DialogTitle>Embed a note</DialogTitle>
      <FieldLabel className="w-full flex-col items-start">
        Note title
        <Command.Input asChild onValueChange={setQuery} value={query}>
          <Input className={TOUCH_HEIGHT} />
        </Command.Input>
      </FieldLabel>
      <Command.List className="max-h-60 min-h-0 overflow-y-auto">
        <Command.Empty className="p-2 text-sm text-muted-foreground">No note has this title.</Command.Empty>
        {rankItems(notes, query)
          .slice(0, 50)
          .map(({ id }) => (
            <Command.Item
              className={`flex cursor-pointer items-center rounded-sm px-2 text-sm text-foreground data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground ${TOUCH_HEIGHT}`}
              key={id}
              onSelect={() => {
                onClose();
                insertEmbed(editor, id);
              }}
              value={id}
            >
              <span className="min-w-0 break-words">{id}</span>
            </Command.Item>
          ))}
      </Command.List>
      <DialogFooter className="mt-0">
        <CancelButton />
      </DialogFooter>
    </Command>
  );
}

export function InsertDialog({ editor, tiddlerTitle }: { editor: TiptapEditor; tiddlerTitle: string }) {
  const [kind, setKind] = useState<InsertKind | null>(null);
  useEffect(() => {
    editor.on("insertDialog", setKind);
    return () => void editor.off("insertDialog", setKind);
  }, [editor]);
  const form = { editor, onClose: () => setKind(null) };
  return (
    <Dialog onOpenChange={form.onClose} open={kind !== null}>
      <DialogContent
        aria-describedby={undefined}
        className="sm:max-w-md"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          editor.commands.focus();
        }}
      >
        {kind === "embed" ? (
          <EmbedForm {...form} tiddlerTitle={tiddlerTitle} />
        ) : (
          <AddressForm {...form} isLink={kind === "link"} />
        )}
      </DialogContent>
    </Dialog>
  );
}
