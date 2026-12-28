/** Sent by the syncadaptor, which cannot import this file and repeats the name. */
export const ORG_CONFLICT_EVENT = "tiddly:org-conflict";

export interface OrgConflict {
  /** The note's title. */
  title: string;
  /** The file name of the copy that kept the user's version. */
  file: string;
  /** What the copy holds. */
  text: string;
}
