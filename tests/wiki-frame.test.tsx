import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../src/App";
import { openDesktopPath } from "../src/lib/api";
import { TestWiki } from "./test-utils";

it("names the wiki frame without a tooltip over the notes", async () => {
  await openDesktopPath(new TestWiki().rootPath);
  render(<App />);
  expect((await screen.findByLabelText("TiddlyWiki")).title).toBe("");
});
