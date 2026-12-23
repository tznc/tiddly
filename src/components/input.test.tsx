import { cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, expect, test } from "vitest";

import { Input } from "./input";
import { Textarea } from "./textarea";

afterEach(cleanup);

test("Input and Textarea forward refs, so callers can focus them", () => {
  const input = createRef<HTMLInputElement>();
  const textarea = createRef<HTMLTextAreaElement>();
  render(
    <>
      <Input ref={input} />
      <Textarea ref={textarea} />
    </>,
  );
  input.current?.focus();
  expect(document.activeElement?.tagName).toBe("INPUT");
  textarea.current?.focus();
  expect(document.activeElement?.tagName).toBe("TEXTAREA");
});
