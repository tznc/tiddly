import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CropIcon,
  ExternalLinkIcon,
  ImageIcon,
  LinkIcon,
  QuoteIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react";
import {
  type FormEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { TabsTrigger } from "../components/ui/tabs";
import { useResizableWidth } from "../hooks/use-resizable-width";
import { type BrowserState, closeBrowser, openBrowser } from "./browser-state";
import { cropPng } from "./crop";
import { type Asset, type FromPage, type PageMode, parsePageMessage, type ToPage } from "./messages";
import { imageMarkup, linkMarkup, quoteMarkup } from "./note-markup";
import { addClip, addToNote, isInRiver, lastNavigation, notesCiting, notesToOffer, onRename, takesText } from "./notes";
import { buildRef, pageKey, pageUrl, parseRef, routeUrl, typedAddress, withoutUser } from "./page-ref";
import type { Place } from "./page-text";
import { type BrowserBridge, useNativeView } from "./use-native-view";

const TOUCH = "pointer-coarse:min-h-11";
const TOUCH_ICON = "pointer-coarse:size-11";
const NEW_NOTE = "";
/** A page that fails to load says nothing, so the pane stops waiting for it after this. */
const LOAD_WAIT_MS = 30_000;

const HINTS: Record<PageMode, string> = {
  read: "Select text on the page to quote it.",
  pick: "Select an image or a link on the page.",
  clip: "Drag a box over the part of the page to clip.",
};

type Props = {
  bridge?: BrowserBridge;
  /** Runs in every page. */
  script: string;
  state: BrowserState;
  /** Changes when notes change, so the page's highlights follow. */
  wikiVersion: number;
  onOpenNote: (title: string) => void;
};

const IconButton = ({ label, children, ...props }: { label: string; children: ReactNode } & ButtonProps) => (
  <Button variant="ghost" size="icon" aria-label={label} title={label} className={TOUCH_ICON} {...props}>
    {children}
  </Button>
);
type ButtonProps = Omit<React.ComponentProps<typeof Button>, "children">;

const MIN_PAGE_WIDTH = 380;
const MAX_NOTE_WIDTH = 900;

/** Makes the notes a column beside the page. Returns the handle between the two. */
const useNoteColumn = (pane: RefObject<Element | null>): ReactElement | null => {
  const [max, setMax] = useState(MAX_NOTE_WIDTH);
  const { width, handle } = useResizableWidth({
    label: "Resize notes",
    storageKey: "tiddly-browser-note-width",
    initial: 360,
    min: 280,
    max,
    edge: "left",
    // In the margin of the notes: the page's own view would lie over it.
    className: "tiddly-note-resize left-full max-[1100px]:hidden",
  });
  useEffect(() => {
    const row = pane.current?.closest(".tiddly-main");
    if (!row || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setMax(Math.min(row.clientWidth - MIN_PAGE_WIDTH, MAX_NOTE_WIDTH)));
    observer.observe(row);
    return () => observer.disconnect();
  }, [pane]);
  useLayoutEffect(() => {
    const row = pane.current?.closest<HTMLElement>(".tiddly-main");
    row?.style.setProperty("--tiddly-note-width", `${width}px`);
    return () => void row?.style.removeProperty("--tiddly-note-width");
  }, [pane, width]);
  return handle;
};

export const BrowserPane = ({ bridge, script, state, wikiVersion, onOpenNote }: Props): ReactElement => {
  const pane = useRef<HTMLElement>(null);
  const place = useRef<HTMLDivElement>(null);
  const noteHandle = useNoteColumn(pane);
  const [url, setUrl] = useState(state.href);
  /** Where our script runs, or "" while it does not: before the first page, and from a new load on. */
  const shownUrl = useRef("");
  /** The last page that reported ready, kept over loads. */
  const readyUrl = useRef("");
  const [typed, setTyped] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  /** The address that was asked for, until its page is there. */
  const [wanted, setWanted] = useState("");
  const [mode, setMode] = useState<PageMode>("read");
  /** The tool the user chose and has no result from yet. A page can post a result that nobody asked for. */
  const asked = useRef<PageMode>("read");
  const [selection, setSelection] = useState<Place | null>(null);
  const [isUnquotable, setIsUnquotable] = useState(false);
  const [asset, setAsset] = useState<Asset | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  /** Phones show the page or the note, not both. */
  const [view, setView] = useState<"page" | "note">("page");
  /** The reference to go to once its page is there. */
  const target = useRef("");
  const navigated = useRef(lastNavigation());
  const isBusy = isLoading || wanted !== "";

  /** The page whose site is named over the address box, while nobody is in the box. */
  const site = typed === null && pageUrl(wanted || url) ? new URL(wanted || url) : null;
  const offers = notesToOffer(url);
  const note = choice !== null && (choice === NEW_NOTE || offers.includes(choice)) ? choice : (offers[0] ?? NEW_NOTE);
  const pageName = title || (pageUrl(url) && new URL(url).hostname);
  const shownNote = useRef(note);
  shownNote.current = note;
  // The shown note stays picked under its new title, or the next quote goes to another note.
  useEffect(
    () => onRename((from, to) => setChoice((now) => (from === now || from === shownNote.current ? to : now))),
    [],
  );

  const send = useCallback((message: ToPage) => void bridge?.browser_send(message).catch(() => {}), [bridge]);
  const choose = (next: PageMode) => {
    asked.current = next;
    setMode(next);
    setAsset(null);
    setStatus("");
    send({ type: "mode", mode: next });
  };
  /** For a new page: the pane and the script in it both go back to reading. */
  const stopTool = useCallback(() => {
    asked.current = "read";
    setMode("read");
    send({ type: "mode", mode: "read" });
  }, [send]);

  const error = useNativeView(bridge, place, state, script, (href) => {
    target.current = parseRef(href) ? href : "";
    // A place on the page that is open needs no load, which would lose what was typed there.
    if (!target.current || routeUrl(href) !== routeUrl(shownUrl.current)) {
      // The open page at an anchor only scrolls, which reports no load to wait for.
      const isScroll = href.includes("#") && pageKey(href) === pageKey(shownUrl.current);
      setWanted(isScroll ? "" : href);
      stopTool();
      setStatus("");
      return true;
    }
    send({ type: "goto", ref: href });
    return false;
  });

  useEffect(() => {
    setView("page");
    setStatus("");
    // Half typed text in the box would name another page than the one that opens.
    setTyped(null);
  }, [state.asked]);

  useEffect(() => {
    if (!wanted) return;
    const timer = window.setTimeout(() => {
      setWanted("");
      setIsLoading(false);
      setStatus("The page did not load. Check the address.");
    }, LOAD_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [wanted, state.asked]);

  // A note opened from the menu or a link would stay hidden behind the page on a phone.
  useEffect(() => {
    if (lastNavigation() === navigated.current) return;
    navigated.current = lastNavigation();
    setView("note");
  }, [wikiVersion]);

  /** Adds to the note, then says so. The new note opens beside the page. */
  const added = (what: string, target: string) => {
    setChoice(target);
    setStatus(`${what} added to ${target}`);
    if (!isInRiver(target)) onOpenNote(target);
    // The pane's own note does not take the page off a phone's screen.
    navigated.current = lastNavigation();
  };

  const onPage = async (message: FromPage) => {
    if (message.type === "ready") {
      // A page that has its own note starts with it, unless the picked note is about this page too.
      const isOtherPage = pageKey(message.url) !== pageKey(readyUrl.current);
      const citing = notesCiting(message.url);
      const own = citing.filter(({ title }) => takesText(title));
      if (isOtherPage && own.length > 0) {
        setChoice((now) => (own.some(({ title }) => title === now) ? now : null));
      }
      setWanted((asked) => (pageKey(asked) === pageKey(message.url) ? "" : asked));
      // The page can be used now. Its load may end much later, or never be reported.
      setIsLoading(false);
      setUrl(message.url);
      setStatus("");
      setSelection(null);
      setIsUnquotable(false);
      // A link to it would name the new page, which may not show it.
      setAsset(null);
      stopTool();
      send({ type: "marks", refs: citing.flatMap(({ refs }) => refs) });
      shownUrl.current = readyUrl.current = message.url;
      if (target.current) send({ type: "goto", ref: target.current });
      target.current = "";
    }
    if (message.type === "missing") setStatus("The page changed: the linked place is not on it any more.");
    if (message.type === "selection") {
      setSelection(message.place);
      setIsUnquotable(Boolean(message.isUnquotable));
      if (message.isUnquotable) setStatus("");
      if (message.place) setAsset(null);
    }
    if (message.type === "asset" && asked.current === "pick") {
      asked.current = "read";
      setMode("read");
      setAsset(message.asset);
    }
    if (message.type === "clip" && asked.current === "clip" && bridge) {
      asked.current = "read";
      try {
        const picture = await bridge.browser_snapshot().finally(() => choose("read"));
        const png = await cropPng(picture, message.rect);
        const ref = buildRef({ url: message.url, quote: message.place?.quote, asset: message.asset });
        added("Clip", addClip(note, pageName, png, ref));
      } catch (reason) {
        setStatus(`Could not clip the page: ${String(reason)}`);
      }
    }
  };

  const handler = useRef(onPage);
  handler.current = onPage;
  useEffect(
    () =>
      bridge?.browser_subscribe((event) => {
        if (event.type === "title") setTitle(event.title);
        if (event.type === "message") {
          const message = parsePageMessage(event.text, event.url);
          if (message) void handler.current(message);
        }
        if (event.type !== "loading" && event.type !== "loaded") return;
        setIsLoading(event.type === "loading");
        // The page before can finish late. A new load ends the wait at once, for it may be a redirect.
        setWanted((asked) => (event.type === "loaded" && pageKey(asked) !== pageKey(event.url) ? asked : ""));
        // A page that fails to load never reports ready, and a link to the one before has to load it again.
        if (event.type === "loading") shownUrl.current = "";
        if (!pageUrl(event.url)) return;
        setUrl(event.url);
        if (event.type === "loading") {
          stopTool();
          setTitle("");
          setStatus("");
          setSelection(null);
          setIsUnquotable(false);
          setAsset(null);
        }
      }),
    [bridge, stopTool],
  );

  // Quotes that were added or deleted in any note show up on the page.
  const marks = JSON.stringify(notesCiting(url).flatMap(({ refs }) => refs));
  useEffect(() => send({ type: "marks", refs: JSON.parse(marks) }), [send, marks, wikiVersion]);

  const hint = isUnquotable && mode === "read" ? "This text cannot be quoted." : HINTS[mode];
  const quoteRef = () => buildRef({ url, quote: selection?.quote });
  const addQuote = () =>
    added(
      "Quote",
      addToNote(note, pageName, (type) =>
        quoteMarkup(type, selection?.blocks ?? selection?.text ?? "", pageName, quoteRef()),
      ),
    );
  const addLink = () =>
    added(
      "Link",
      addToNote(note, pageName, (type) => linkMarkup(type, pageName, quoteRef())),
    );
  const addAsset = (isImage: boolean) => {
    if (!asset) return;
    const ref = buildRef({ url, asset: asset.src });
    const label = `${asset.name || new URL(asset.src).pathname.split("/").pop() || "Asset"} on ${pageName}`;
    const markup = (type: string) =>
      isImage ? imageMarkup(type, withoutUser(asset.src), asset.name, pageName, ref) : linkMarkup(type, label, ref);
    added(isImage ? "Image" : "Link", addToNote(note, pageName, markup));
    setAsset(null);
  };

  const go = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const address = typedAddress(typed ?? url);
    if (!address) return setStatus("Enter a web address, such as example.com.");
    setTyped(null);
    // As browsers do: the box is left, so the site of the page is named over it.
    event.currentTarget.querySelector("input")?.blur();
    openBrowser(address);
  };

  const isOpen = Boolean(bridge && state.href && !error);
  const tool = (own: PageMode, label: string, icon: ReactNode) => (
    <Button
      variant="ghost"
      className={`${TOUCH} aria-pressed:bg-accent`}
      aria-pressed={mode === own}
      disabled={!isOpen || isBusy}
      onClick={() => choose(mode === own ? "read" : own)}
    >
      {icon}
      <span>{label}</span>
    </Button>
  );

  return (
    <section
      ref={pane}
      aria-label="Web browser"
      data-view={view}
      className="tiddly-browser relative flex h-full flex-col border-r border-border bg-background text-foreground"
    >
      <header className="flex shrink-0 items-center gap-1 border-b border-border bg-card px-2 py-1">
        <IconButton label="Back" disabled={!isOpen} onClick={() => void bridge?.browser_go("back")}>
          <ArrowLeftIcon aria-hidden />
        </IconButton>
        <IconButton label="Forward" disabled={!isOpen} onClick={() => void bridge?.browser_go("forward")}>
          <ArrowRightIcon aria-hidden />
        </IconButton>
        <IconButton label="Reload" disabled={!isOpen} onClick={() => void bridge?.browser_go("reload")}>
          <RotateCwIcon aria-hidden className={isLoading ? "animate-spin motion-reduce:animate-none" : ""} />
        </IconButton>
        <form className="relative min-w-0 flex-1" onSubmit={go}>
          <Input
            aria-label="Web address"
            className={`peer ${TOUCH} ${site ? "not-focus:text-transparent" : ""}`}
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus={!state.href}
            placeholder="example.com"
            value={typed ?? pageUrl(wanted || url)}
            onChange={(event) => setTyped(event.target.value)}
            onFocus={(event) => event.target.select()}
            onBlur={() => state.href && setTyped(null)}
          />
          {site && (
            // Right to left, so a long host loses its start and keeps the end, which says whose site it is.
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-2.75 inset-y-0 flex items-center text-base peer-focus:hidden md:text-sm forced-colors:hidden"
            >
              {site.protocol === "http:" && <span>http://</span>}
              <span dir="rtl" className="min-w-0 truncate">
                <bdi dir="ltr">{site.host}</bdi>
              </span>
            </span>
          )}
        </form>
        <span className="max-sm:hidden">
          <IconButton
            label="Open in your browser"
            disabled={!bridge || !url.startsWith("https://")}
            onClick={() => void bridge?.calendar_open_url(url)}
          >
            <ExternalLinkIcon aria-hidden />
          </IconButton>
        </span>
        <IconButton label="Close web browser" onClick={closeBrowser}>
          <XIcon aria-hidden />
        </IconButton>
      </header>
      <div role="group" aria-label="Show" className="tiddly-browser-switch shrink-0 border-b border-border bg-card">
        {(["page", "note"] as const).map((name) => (
          <TabsTrigger
            key={name}
            active={view === name}
            aria-pressed={view === name}
            className="min-h-11 flex-1 justify-center text-sm"
            onClick={() => setView(name)}
          >
            {name === "page" ? "Page" : "Note"}
          </TabsTrigger>
        ))}
      </div>
      <div ref={place} className="tiddly-browser-page min-h-0 flex-1 bg-muted/40">
        {!isOpen && (
          <p role={error ? "alert" : undefined} className="m-0 p-6 text-center text-sm text-muted-foreground">
            {error || (bridge ? "Enter an address to open a web page." : "Web pages open only in the Tiddly app.")}
          </p>
        )}
      </div>
      <footer className="tiddly-browser-bar flex shrink-0 flex-col gap-1 border-t border-border bg-card px-2 py-1.5">
        {(selection || asset) && (
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm">
              {asset ? asset.name || withoutUser(asset.src) : `“${selection?.text}”`}
            </span>
            {asset?.kind === "image" && (
              <Button className={TOUCH} onClick={() => addAsset(true)}>
                <ImageIcon aria-hidden /> Add image
              </Button>
            )}
            {selection && !asset && (
              <Button className={TOUCH} onClick={addQuote}>
                <QuoteIcon aria-hidden /> Quote
              </Button>
            )}
            <Button className={TOUCH} onClick={asset ? () => addAsset(false) : addLink}>
              <LinkIcon aria-hidden /> Link
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1">
          {tool("pick", "Image or link", <ImageIcon aria-hidden />)}
          {tool("clip", "Clip", <CropIcon aria-hidden />)}
          <NativeSelect
            size="sm"
            aria-label="Add to note"
            className="ml-auto min-w-0 max-w-52"
            value={note}
            onChange={(event) => setChoice(event.target.value)}
          >
            {offers.map((title_) => (
              <NativeSelectOption key={title_} value={title_}>
                {title_}
              </NativeSelectOption>
            ))}
            <NativeSelectOption value={NEW_NOTE}>New note</NativeSelectOption>
          </NativeSelect>
        </div>
        <p role="status" className="m-0 truncate text-xs text-muted-foreground">
          {status || (isOpen ? (isBusy ? "Loading..." : hint) : "")}
        </p>
      </footer>
      {noteHandle}
    </section>
  );
};
