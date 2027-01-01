/** What the pane and the script in the page say to each other. */
import { pageUrl, type Quote } from "./page-ref";
import type { Block, Place } from "./page-text";

/** As in src-tauri/src/browser/mod.rs, which drops a longer message from a page. */
export const MAX_MESSAGE_BYTES = 256 * 1024;

/** `pick` takes the next image or link; `clip` draws a box. */
export type PageMode = "read" | "pick" | "clip";

export type Asset = { src: string; name: string; kind: "image" | "media" | "link" };
/** In the page's CSS pixels, from the top left of what is on screen, which a pinch zoom makes smaller. */
export type ClipRect = { x: number; y: number; width: number; height: number; viewWidth: number };

export type ToPage =
  { type: "marks"; refs: string[] } | { type: "goto"; ref: string } | { type: "mode"; mode: PageMode };

export type FromPage = { url: string } & (
  | { type: "ready" }
  /** The place a link named is not on the page. */
  | { type: "missing" }
  /** `isUnquotable`: text is selected that has no place. */
  | { type: "selection"; place: Place | null; isUnquotable?: boolean }
  | { type: "asset"; asset: Asset }
  /** `asset` is the picture in a box that holds no text. */
  | { type: "clip"; rect: ClipRect; place: Place | null; asset?: string }
);

type Loose = Record<string, unknown>;

const isObject = (value: unknown): value is Loose => typeof value === "object" && value !== null;
const isText = (value: unknown): value is string => typeof value === "string";
const isOptionalText = (value: unknown) => value === undefined || isText(value);

const isQuote = (value: unknown): value is Quote =>
  isObject(value) &&
  isText(value.start) &&
  value.start !== "" &&
  [value.end, value.prefix, value.suffix].every(isOptionalText);

const isBlock = (value: unknown): value is Block =>
  isObject(value) && isText(value.text) && typeof value.isCode === "boolean";

/**
 * The page sends the words of a place once. With `blocks`, they are made from those here, so the pane shows
 * what it will save.
 */
const readPlace = (value: unknown): Place | null => {
  if (!isObject(value) || !isQuote(value.quote)) return null;
  const { quote, blocks, text } = value;
  if (blocks === undefined) return isText(text) ? { text, quote } : null;
  if (!Array.isArray(blocks) || blocks.length === 0 || !blocks.every(isBlock)) return null;
  return { text: blocks.map((block) => block.text).join("\n"), quote, blocks };
};

const isAsset = (value: unknown): value is Asset =>
  isObject(value) &&
  isText(value.src) &&
  pageUrl(value.src) !== "" &&
  isText(value.name) &&
  ["image", "media", "link"].includes(String(value.kind));

const isRect = (value: unknown): value is ClipRect =>
  isObject(value) &&
  [value.x, value.y, value.width, value.height, value.viewWidth].every(
    (side) => typeof side === "number" && side >= 0 && side < 100_000,
  );

/** Null for anything our script did not send: the page can post here as well. `at` is where the page is. */
export const parsePageMessage = (text: string, at: string): FromPage | null => {
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(message) || !isText(message.url) || !pageUrl(message.url)) return null;
  // A page can change its own path without loading, never its site.
  if (!pageUrl(at) || new URL(message.url).origin !== new URL(at).origin) return null;
  const { url, type, place, asset, rect, isUnquotable } = message;
  if (type === "ready" || type === "missing") return { type, url };
  if (type === "asset" && isAsset(asset)) return { type, url, asset };
  const words = place === null ? null : readPlace(place);
  if (place !== null && !words) return null;
  if (type === "selection") return { type, url, place: words, ...(isUnquotable === true && { isUnquotable }) };
  if (type !== "clip" || !isRect(rect)) return null;
  if (asset === undefined) return { type, url, rect, place: words };
  return isText(asset) && pageUrl(asset) ? { type, url, rect, place: words, asset } : null;
};
