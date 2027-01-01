import { render, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "../src/App";
import { OrgOffNotice } from "../src/wiki/plugins/components/org-off-notice";
import { TestWiki, Verifier } from "./test-utils";

type Tw = {
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddler(title: string): { fields: Record<string, string> } | undefined;
    relinkTiddler(from: string, to: string): void;
  };
};

const SOURCE = "#+TITLE: Plan\n* TODO Heading\n  indented   <$button>Run</$button> <b>bold</b> {{Other}} [[Other]]\n";
const OFF = `?disabledPlugins=${encodeURIComponent('["$:/plugins/tiddly-app-org"]')}`;
const CALLOUT = "Org-mode is off, so this note shows as plain text.";

describe("Org notes with Org-mode off", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const open = async (search: string) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open({ search });
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title: "Other", text: "embedded" });
    tw.wiki.addTiddler({ title: "Plan", type: "text/x-org", text: SOURCE });
    tw.wiki.addTiddler({ title: "Second", type: "text/x-org", text: "* two" });
    tw.wiki.addTiddler({ title: "Host", text: "{{Plan}}" });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Plan Second Host" });
    const note = (title: string) =>
      waitFor(
        () => {
          const element = iframeBody.querySelector<HTMLElement>(`[data-tiddler-title="${title}"] .tc-tiddler-body`);
          expect(element?.textContent).toBeTruthy();
          return element!.parentElement!;
        },
        { timeout: 15000 },
      );
    return { note, tw, user };
  };

  it("shows the source as text, with a callout that stays dismissed", async () => {
    const { note, tw, user } = await open(OFF);
    const plan = await note("Plan");
    const host = await note("Host");
    await user.click(await within(host).findByRole("button", { name: "Expand Plan" }));
    for (const view of [plan, within(host).getByTestId("wikitext-preview")]) {
      const source = await waitFor(() => {
        const element = view.querySelector<HTMLElement>("pre");
        expect(element).toBeTruthy();
        return element!;
      });
      expect(source.textContent).toBe(SOURCE);
      expect(source.children).toHaveLength(0);
      expect(source.className).toContain("whitespace-pre-wrap");
    }
    expect(within(plan).getByText(CALLOUT)).toBeTruthy();
    expect(within(host).queryByText(CALLOUT)).toBeNull();

    await user.click(within(plan).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(plan.ownerDocument.body.textContent).not.toContain(CALLOUT));
    expect(plan.ownerDocument.activeElement?.className).toContain("more-tiddler-actions");
    expect(tw.wiki.getTiddler("$:/config/tiddly-org/off-callout")?.fields.text).toBe("hide");
    await waitFor(() => {
      const file = wiki!.listTidBasenames().find((name) => name.includes("off-callout"));
      expect(file && Verifier.tiddlerContains(`${wiki!.tiddlersDir}/${file}`, "hide")).toBe(true);
    });
  });

  it("still moves an Org note's links when a note is renamed", async () => {
    const { note, tw } = await open(OFF);
    await note("Plan");
    tw.wiki.relinkTiddler("Other", "Renamed");
    expect(tw.wiki.getTiddler("Plan")?.fields.text).toBe(SOURCE.replace("[[Other]]", "[[Renamed]]"));
  });

  it("uses the Org parser and shows no callout with Org-mode on", async () => {
    const { note } = await open("");
    const plan = await note("Plan");
    expect(plan.querySelector(".tc-tiddler-body h1")).toBeTruthy();
    expect(plan.querySelector(".tc-tiddler-body pre")).toBeNull();
    expect(within(plan).queryByText(CALLOUT)).toBeNull();
  });
});

describe("OrgOffNotice", () => {
  it("opens the plugin settings and dismisses", async () => {
    const post = vi.spyOn(window.parent, "postMessage");
    const dismiss = vi.fn();
    const view = render(<OrgOffNotice canOpenSettings onDismiss={dismiss} />);
    const user = userEvent.setup();
    await user.click(view.getByRole("button", { name: "Turn on in Settings" }));
    expect(post).toHaveBeenCalledWith({ type: "tiddly:open-settings", tab: "plugins" }, "*");
    await user.click(view.getByRole("button", { name: "Dismiss" }));
    expect(dismiss).toHaveBeenCalled();
    post.mockRestore();
  });

  it("has no Settings button where Settings cannot open", () => {
    const view = render(<OrgOffNotice canOpenSettings={false} onDismiss={() => {}} />);
    expect(view.queryByRole("button", { name: "Turn on in Settings" })).toBeNull();
  });
});
