import type { TwFields } from "../lib/api";

/** Whether the folder holds notes of the user's own: the starter note counts only once it was edited. */
export const holdsOwnNotes = (tiddlers: TwFields[]) =>
  tiddlers.some(
    ({ title, created, modified }) => !title.startsWith("$:/") && (title !== "GettingStarted" || created !== modified),
  );
