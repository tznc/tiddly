import { render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

it("stops watching the time when the Calendar leaves the Reminders tab", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeQueries, iframeWin, user } = await wiki.open();
  const view = iframeWin as unknown as Window;
  const added = vi.spyOn(view, "addEventListener");
  const removed = vi.spyOn(view, "removeEventListener");
  const tab = (name: string) =>
    iframeQueries.findByText(name, { selector: '[data-tiddly-part="calendar:tabs"] button' });

  await user.click(await iframeQueries.findByLabelText("Calendar view"));
  added.mockClear();
  await user.click(await tab("Reminders"));
  const onFocus = await waitFor(() => {
    const call = added.mock.calls.find(([type]) => type === "focus");
    expect(call).toBeDefined();
    return call![1];
  });
  await user.click(await tab("Events"));

  await waitFor(() => expect(removed).toHaveBeenCalledWith("focus", onFocus));
  wiki.disposeWikiShellIframe();
});
