/** What the pane and the script in the page say to each other. */
import { pageUrl, type Quote } from "./page-ref";
import type { Place } from "./page-text";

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
  | { type: "selection"; place: Place | null }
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

const isBlock = (value: unknown) => isObject(value) && isText(value.text) && typeof value.isCode === "boolean";

const bare = (text: string): string => text.replace(/\s/g, "");

/** The pane shows `text` and writes `blocks`, so both have to hold the same words. */
const holds = (blocks: unknown, text: string): boolean =>
  Array.isArray(blocks) && blocks.every(isBlock) && bare(blocks.map((block) => block.text).join("")) === bare(text);

const isPlace = (value: unknown): value is Place =>
  isObject(value) &&
  isText(value.text) &&
  isQuote(value.quote) &&
  (value.blocks === undefined || holds(value.blocks, value.text));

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
  const { url, type, place, asset, rect } = message;
  if (type === "ready" || type === "missing") return { type, url };
  if (type === "asset" && isAsset(asset)) return { type, url, asset };
  if (place !== null && !isPlace(place)) return null;
  if (type === "selection") return { type, url, place };
  if (type !== "clip" || !isRect(rect)) return null;
  if (asset === undefined) return { type, url, rect, place };
  return isText(asset) && pageUrl(asset) ? { type, url, rect, place, asset } : null;
};
