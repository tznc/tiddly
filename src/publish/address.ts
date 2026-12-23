// The <address> part of pub.tiddly.app/<username>/<address>/.
import { isValidSlug } from "../web/names";

// Letters that Unicode does not split into a plain letter and an accent.
const PLAIN: Record<string, string> = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d" };

/** A valid address made from the wiki's title: "Café Notes" gives "cafe-notes". */
export const addressFor = (title: string): string =>
  title
    .toLowerCase()
    .replace(/[ßæœøłđ]/g, (letter) => PLAIN[letter])
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-/, "")
    .slice(0, 64)
    .replace(/-$/, "") || "wiki";

/** Why this address is not allowed, or null when it is. */
export const addressProblem = (address: string): string | null => {
  if (isValidSlug(address)) return null;
  if (!address) return "Enter an address.";
  if (address.length > 64) return "Use 64 characters or fewer.";
  if (/[^a-z0-9-]/.test(address)) return "Use only the letters a to z, digits and hyphens, with no spaces.";
  return "Start and end with a letter or digit, and use one hyphen at a time.";
};
