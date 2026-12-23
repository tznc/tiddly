import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

/* jsdom ignores the sandbox and the policy. app-shell.spec.ts submits real forms in Chromium. */
describe("forms in the wiki", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("run their handlers, but never leave the page", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframe, iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();

    expect(iframe.getAttribute("sandbox")?.split(" ")).toContain("allow-forms");
    const policies = iframeDoc.head.querySelectorAll('meta[http-equiv="Content-Security-Policy"]');
    expect(Array.from(policies, (policy) => policy.getAttribute("content"))).toContain("form-action 'none'");

    const stopped: boolean[] = [];
    iframeWin.addEventListener("submit", (event) => stopped.push(event.defaultPrevented));
    iframeDoc.body.insertAdjacentHTML(
      "beforeend",
      `<form action="https://example.com/"><button>Send</button></form>
       <form method="dialog">
         <button formmethod="post" formaction="https://example.com/">Send by button</button>
         <button>Close dialog</button>
       </form>
       <form><button formmethod="dialog">Close by button</button></form>`,
    );
    for (const name of ["Send", "Send by button", "Close dialog", "Close by button"])
      await user.click(iframeQueries.getByText(name));
    expect(stopped).toEqual([true, true, false, false]);
  }, 30000);
});
