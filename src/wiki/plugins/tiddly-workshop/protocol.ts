/** Messages between the workshop and its preview frame. */

type Fields = Record<string, string>;

export type LogLevel = "log" | "info" | "warn" | "error";

/** Workshop to frame: run this pack against these sample notes. */
export interface RenderMessage {
  type: "tiddly:workshop-render";
  /** Echoed back, so an answer to an older edit can be told apart. */
  run: number;
  pack: Fields;
  /** Name of the widget to show, without `<$` and `/>`. */
  widget: string;
  notes: Fields[];
  /** Starts from the sample notes again. Otherwise the preview keeps what the plugin saved. */
  reset: boolean;
  dark: boolean;
}

/** Frame to workshop. */
export type FrameMessage =
  | { type: "tiddly:workshop-ready" }
  | { type: "tiddly:workshop-rendered"; run: number }
  | { type: "tiddly:workshop-log"; run: number; level: LogLevel; text: string };

export const FRAME_QUERY = "workshop=1";
export const LOG_TEXT_LIMIT = 2000;
