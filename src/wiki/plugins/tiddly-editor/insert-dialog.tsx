/** The dialog of the Link, Image and Embed commands: `window.prompt` answers null at once in the macOS app. */
import { type Editor as TiptapEditor, Extension, getMarkRange, type Range } from "@tiptap/core";
import { keydownHandler } from "@tiptap/pm/keymap";
import { Plugin } from "@tiptap/pm/state";
import { Command } from "cmdk";
import { Upload } from "lucide-react";
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from "react";

import { Button } from "../components/ui/button";
import { Combobox } from "../components/ui/combobox";
import { Dialog, DialogBody, DialogClose, DialogContent, DialogFooter, DialogTitle } from "../components/ui/dialog";
import { Field, FieldError, FieldLabel } from "../components/ui/field";
import { Input } from "../components/ui/input";
import { decodeTitle } from "../tiddly-board/board-core";
import { rankItems } from "./citation-picker";
import { embedContent } from "./drawing";
import { chain } from "./Editor";

declare const $tw: {
  Tiddler: new (...fields: object[]) => object;
  wiki: {
    filterTiddlers(filter: string): string[];
    tiddlerExists(title: string): boolean;
    addTiddler(tiddler: object): void;
    getCreationFields(): object;
    getModificationFields(): object;
  };
};

declare module "@tiptap/core" {
  interface EditorEvents {
    insertDialog: InsertKind;
  }
}

type InsertKind = "link" | "image" | "embed";
type FormProps = { editor: TiptapEditor; onClose: () => void; tiddlerTitle: string };

export const TOUCH_HEIGHT = "min-h-[44px] sm:min-h-9";

/** The command that opens the dialog. The slash menu passes the `range` it was typed in, which goes away first. */
export function askFor(kind: InsertKind) {
  return (editor: TiptapEditor, range?: Range): void => {
    if (range) chain(editor).deleteRange(range).run();
    editor.emit("insertDialog", kind);
  };
}

/** Mod+K on a selection or in a link opens Link. Otherwise the key goes on to the command palette. */
export const LinkKey = Extension.create({
  name: "linkKey",
  addProseMirrorPlugins() {
    const { editor } = this;
    const onKey = keydownHandler({
      "Mod-k": () => {
        if (editor.state.selection.empty && !editor.isActive("link")) return false;
        askFor("link")(editor);
        return true;
      },
    });
    const handleKeyDown: typeof onKey = (view, event) => {
      const taken = onKey(view, event);
      // The palette listens on the window.
      if (taken) event.stopPropagation();
      return taken;
    };
    return [new Plugin({ props: { handleKeyDown } })];
  },
});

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

function insertLink(editor: TiptapEditor, href: string, text: string, label: string): void {
  const { from, to, text: oldText } = linkTarget(editor);
  const steps = chain(editor).focus();
  if (from < to && (text === oldText || !oldText)) {
    // Without old text, the link holds an image, which stays. The editor cannot link code, so code becomes text.
    steps.setTextSelection({ from, to }).unsetCode().setLink({ href }).setTextSelection(to);
  } else {
    const link = { type: "text", text: text.trim() ? text : label, marks: [{ type: "link", attrs: { href } }] };
    steps.insertContentAt({ from, to }, link);
  }
  // What is typed next is not part of the link.
  steps.unsetMark("link").run();
}

export function removeLink(editor: TiptapEditor): void {
  chain(editor).focus().extendMarkRange("link").unsetLink().setTextSelection(editor.state.selection).run();
}

function insertEmbed(editor: TiptapEditor, title: string): void {
  const { doc, selection } = editor.state;
  const content = embedContent(editor, title);
  // As text, the braces must not stick to the word before them.
  if (content.type === "text" && /\S$/.test(doc.textBetween(selection.$to.start(), selection.to))) {
    content.text = ` ${content.text}`;
  }
  chain(editor).focus().insertContentAt(selection.to, content).run();
}

const WEB_ADDRESS = /^((https?|mailto):|([\w-]+\.)+[a-z]{2,}([/?#]|$))/i;

const insertImage = (editor: TiptapEditor, src: string, alt: string) =>
  chain(editor)
    .focus()
    .insertContentAt(editor.state.selection.to, {
      type: "image",
      attrs: { src, alt: alt.trim() },
    })
    .run();

/** Saves a picture file as an image note and returns its title, which never replaces another note. */
async function storeImage(file: File): Promise<string> {
  // Without these characters, wikitext and Markdown can both name the title.
  const name = file.name.replace(/[\s[\]{}|()<>#%:"\\^`]+/g, "-");
  let title = name;
  for (let n = 2; $tw.wiki.tiddlerExists(title); n++) title = name.replace(/(\.[^.]*)?$/, `-${n}$1`);
  // TiddlyWiki keeps SVG as text and other pictures as base64.
  const svg = file.type === "image/svg+xml";
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(svg ? String(reader.result) : String(reader.result).replace(/^[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    if (svg) reader.readAsText(file);
    else reader.readAsDataURL(file);
  });
  const fields = { title, type: file.type, text };
  $tw.wiki.addTiddler(new $tw.Tiddler($tw.wiki.getCreationFields(), fields, $tw.wiki.getModificationFields()));
  return title;
}

/** The address as the note can save it: `example.com` is a website, unless a note has that name. */
function toHref(editor: TiptapEditor, isLink: boolean, address: string): string {
  const isNote = $tw.wiki.tiddlerExists(address);
  // In Markdown only `#Title` opens a note.
  if (isLink && isNote && !isWikitext(editor))
    return `#${address
      .replace(/[\s%<>\\]/g, encodeURIComponent)
      .replace(/\(/g, "%28")
      .replace(/\)/g, "%29")}`;
  const isWebsite = isLink && !isNote && WEB_ADDRESS.test(address) && !/^(https?|mailto):/i.test(address);
  const reserved = isWikitext(editor) ? /[[\]|]/g : /\s/g;
  return `${isWebsite ? "https://" : ""}${address}`.replace(reserved, (character) => encodeURIComponent(character));
}

/** The editor's own check for links, which refuses `javascript:`. */
function isAllowed(editor: TiptapEditor, address: string): boolean {
  const link = editor.extensionManager.extensions.find(({ name }) => name === "link")?.options;
  return Boolean(link?.isAllowedUri(address, link));
}

/** The notes a dialog offers: not this one, and none whose title has characters that `unfit` matches. */
const noteTitles = (tiddlerTitle: string, unfit?: RegExp) =>
  $tw.wiki
    .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]!sort[modified]]")
    .filter((title) => title !== tiddlerTitle && !unfit?.test(title))
    .map((id) => ({ id }));

type NoteFieldProps = {
  editor: TiptapEditor;
  tiddlerTitle: string;
  value: string;
  error: string;
  onPick: () => void;
};

/** The notes that have the typed words, the exact title first. A web address searches nothing. */
const matchingNotes = (titles: string[], text: string) =>
  WEB_ADDRESS.test(text)
    ? []
    : rankItems(
        titles.map((id) => ({ id })),
        text,
      )
        .map(({ id }) => id)
        .sort((a, b) => Number(b === text) - Number(a === text));

/** The address of a link: what is typed also searches the notes, and a chosen note fills it in. */
function NoteField({ editor, tiddlerTitle, value, error, onPick }: NoteFieldProps) {
  const [address, setAddress] = useState(value);
  const [titles] = useState(() =>
    // A wikitext link cannot hold these characters, or a title that looks like a script.
    (isWikitext(editor)
      ? noteTitles(tiddlerTitle, /[[\]|]/).filter(({ id }) => isAllowed(editor, id))
      : noteTitles(tiddlerTitle)
    ).map(({ id }) => id),
  );
  return (
    <Field data-invalid={Boolean(error)}>
      <Combobox
        aria-invalid={Boolean(error)}
        className={TOUCH_HEIGHT}
        filter={matchingNotes}
        items={titles}
        label="Note or web address"
        name="address"
        onSelect={(title) => {
          setAddress(title);
          onPick();
        }}
        onValueChange={setAddress}
        placeholder="Type a note title or paste a link"
        value={address}
      />
      <FieldError>{error || null}</FieldError>
    </Field>
  );
}

function AddressForm({ editor, isLink, onClose, tiddlerTitle }: FormProps & { isLink: boolean }) {
  const [target] = useState(() => (isLink ? linkTarget(editor) : { href: "", text: "" }));
  // A Markdown link to a note shows the note's title.
  const [shown] = useState(() =>
    !isWikitext(editor) && target.href.startsWith("#") ? decodeTitle(target.href.slice(1)) : target.href,
  );
  const [error, setError] = useState({ name: "", message: "" });
  const picker = useRef<HTMLInputElement>(null);
  const [textLabel, textHint] = isLink ? ["Text", "Same as the address"] : ["Description", "What the image shows"];
  const title = target.href ? "Edit link" : isLink ? "Add link" : "Add image";

  /** The form's inputs, and whether the note can take a link or an image with this text. */
  const check = (form: HTMLFormElement) => {
    const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
    const fail = (name: string, message: string) => {
      setError({ name, message });
      input(name).focus();
    };
    const text = input("text").value;
    let ok = false;
    if (editor.isActive("codeBlock")) fail("address", "A code block cannot hold links or images.");
    else if (isWikitext(editor) && /[[\]|]/.test(text)) fail("text", "Leave out the characters [ ] and |.");
    else ok = true;
    return { input, fail, text, ok };
  };

  const chooseFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const { form, files } = event.target;
    const file = files?.[0];
    // So that the same file can be chosen again after a message.
    event.target.value = "";
    if (!file || !form) return;
    const { fail, text, ok } = check(form);
    if (!ok) return;
    if (!file.type.startsWith("image/")) return fail("address", "Choose a picture file.");
    try {
      const title = await storeImage(file);
      onClose();
      // The Markdown plugin decodes a title only after `#`.
      const plain = isWikitext(editor) || encodeURI(title) === title;
      insertImage(editor, plain ? title : `#${encodeURIComponent(title)}`, text);
    } catch {
      fail("address", "Could not read this file.");
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { input, fail, text, ok } = check(event.currentTarget);
    if (!ok) return;
    const address = input("address").value.trim();
    if (!address) return fail("address", "Enter an address.");
    const unchanged = address === shown && Boolean(target.href);
    const href = unchanged ? target.href : toHref(editor, isLink, address);
    if (isLink && !unchanged && isWikitext(editor) && /[[\]|]/.test(address) && $tw.wiki.tiddlerExists(address))
      return fail("address", "A wikitext link cannot hold a title with [ ] or |.");
    // A Markdown note link may hold any title.
    if (!isAllowed(editor, href.startsWith("#") ? href : address))
      return fail("address", "Use an address that starts with https://.");
    onClose();
    if (isLink) return insertLink(editor, href, text, $tw.wiki.tiddlerExists(address) ? address : href);
    insertImage(editor, href, text);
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
    // A short window leaves no room for the wider gap: the fields would scroll, and move when one gets the focus.
    <form className="flex min-h-0 flex-col gap-4 [@media(max-height:500px)]:gap-3" onSubmit={submit}>
      <DialogTitle>{title}</DialogTitle>
      {/* The fields scroll in a short window, so they never go under the buttons. The margin keeps focus rings whole. */}
      <DialogBody className="-m-1 space-y-4 p-1">
        {isLink ? (
          <NoteField
            editor={editor}
            error={error.name === "address" ? error.message : ""}
            onPick={() => setError({ name: "", message: "" })}
            tiddlerTitle={tiddlerTitle}
            value={shown}
          />
        ) : (
          <>
            <Button
              className={`w-full justify-center ${TOUCH_HEIGHT}`}
              onClick={() => picker.current?.click()}
              type="button"
            >
              <Upload aria-hidden /> Choose file
            </Button>
            <input accept="image/*" aria-label="Image file" hidden onChange={chooseFile} ref={picker} type="file" />
            {field("address", "Or paste a web address", "", "https://example.com")}
          </>
        )}
        {field("text", textLabel, target.text, textHint)}
      </DialogBody>
      <DialogFooter className="mt-0">
        {target.href ? (
          <DialogClose asChild onClick={() => removeLink(editor)}>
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

function EmbedForm({ editor, onClose, tiddlerTitle }: FormProps) {
  const [query, setQuery] = useState("");
  // `{{…}}` cannot hold the title of a note with these characters, and a note cannot show itself.
  const [notes] = useState(() => noteTitles(tiddlerTitle, /[{}|]|!!|##/));
  const matches = rankItems(notes, query);
  const more = matches.length - 50;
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
        {matches.slice(0, 50).map(({ id }) => (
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
      {more > 0 && (
        <p className="text-sm text-muted-foreground">
          {more} more {more === 1 ? "note" : "notes"}. Type more of the title.
        </p>
      )}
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
  const form = { editor, onClose: () => setKind(null), tiddlerTitle };
  return (
    <Dialog onOpenChange={form.onClose} open={kind !== null}>
      <DialogContent
        aria-describedby={undefined}
        className="sm:max-w-md"
        onOpenAutoFocus={(event) => {
          if (kind !== "image") return;
          // The first control is Choose file: an address can still be typed or pasted at once.
          event.preventDefault();
          (event.target as HTMLElement).querySelector<HTMLInputElement>("[name=address]")?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          editor.commands.focus();
        }}
      >
        {kind === "embed" ? <EmbedForm {...form} /> : <AddressForm {...form} isLink={kind === "link"} />}
      </DialogContent>
    </Dialog>
  );
}
