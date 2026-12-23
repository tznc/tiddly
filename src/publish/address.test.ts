import { expect, it } from "vitest";

import { isValidSlug } from "../web/names";
import { addressFor, addressProblem } from "./address";

it.each([
  ["Garden Notes", "garden-notes"],
  ["Notes 日本", "notes"],
  ["日本", "wiki"],
  ["Notizen für Ärzte", "notizen-fur-arzte"],
  ["Große Straße", "grosse-strasse"],
  [`${"a".repeat(63)} b`, "a".repeat(63)],
])("proposes a valid address for %j", (title, address) => {
  expect(addressFor(title)).toBe(address);
  expect(isValidSlug(address)).toBe(true);
});

it.each([
  ["", "Enter an address."],
  ["my notes", "Use only the letters a to z, digits and hyphens, with no spaces."],
  ["café", "Use only the letters a to z, digits and hyphens, with no spaces."],
  ["-notes", "Start and end with a letter or digit, and use one hyphen at a time."],
  ["my--notes", "Start and end with a letter or digit, and use one hyphen at a time."],
  ["a".repeat(65), "Use 64 characters or fewer."],
  ["field-notes", null],
])("explains why %j cannot be used", (address, problem) => {
  expect(addressProblem(address)).toBe(problem);
  expect(isValidSlug(address)).toBe(problem === null);
});
