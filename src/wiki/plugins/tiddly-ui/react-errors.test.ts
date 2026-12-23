import { describe, expect, it } from "vitest";
import { explainError } from "./react-errors";

const minified = (code: number) =>
  `Minified React error #${code}; visit https://reactjs.org/docs/error-decoder.html?invariant=${code}&args[]=x for the full message or use the non-minified dev environment for full errors and additional helpful warnings.`;

describe("explainError", () => {
  it("says what to fix for the usual mistakes", () => {
    expect(explainError(`Error: ${minified(301)}`)).toBe(
      "Error: The component sets state each time it renders, so it never stops. Set state in an event handler or an effect.",
    );
    expect(explainError(minified(130))).toContain("Check its name and its import.");
  });

  it("leaves every other message alone", () => {
    expect(explainError(minified(999))).toBe(minified(999));
    expect(explainError("No list to show")).toBe("No list to show");
  });
});
