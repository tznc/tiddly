/** A wiki shared with you as viewer: your edits would reach nobody. */

/** Posted by the shell to the wiki iframe with `viewOnly`. */
export const VIEW_ONLY_MESSAGE = "tiddly:view-only";

/** Posted by the wiki iframe once it listens, so a role read before that is not lost. */
export const VIEW_ONLY_REQUEST_MESSAGE = "tiddly:view-only-request";

/** Exists only while view-only. `$:/temp/` is never saved, and widgets refresh when it changes. */
export const VIEW_ONLY_TITLE = "$:/temp/tiddly/view-only";

export const isViewOnly = (wiki: { getTiddler(title: string): unknown }) => Boolean(wiki.getTiddler(VIEW_ONLY_TITLE));
