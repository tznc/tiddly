/** Messages between the workshop and its preview frame. */

type Fields = Record<string, string>;

export const LOG_LEVELS = ["log", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Workshop to frame: run this pack against these sample notes. */
export interface RenderMessage {
  type: "tiddly:workshop-render";
  /** Echoed back, so an answer to an older edit can be told apart. */
  run: number;
  pack: Fields;
  /** Name of the widget to show, without `<$` and `/>`. */
  widget: string;
  /** Attributes for the widget, as written in a note. */
  attributes: string;
  notes: Fields[];
  /** Starts from the sample notes again. Otherwise the preview keeps what the plugin saved. */
  reset: boolean;
  dark: boolean;
  /** Line of the module on which the plugin's own code starts. */
  firstLine: number;
}

/** Frame to workshop. */
export type FrameMessage =
  | { type: "tiddly:workshop-ready" }
  | { type: "tiddly:workshop-rendered"; run: number }
  /** The plugin did not load, crashed, or has a loop that does not end. It must not run in the wiki. */
  | { type: "tiddly:workshop-failed"; run: number; reason: "load" | "loop" | "crash" }
  | { type: "tiddly:workshop-log"; run: number; level: LogLevel; text: string };

export const FRAME_QUERY = "workshop=1";
/** Added when the user allows the preview to use the network. */
export const NETWORK_QUERY = "network=1";
export const LOG_TEXT_LIMIT = 2000;
