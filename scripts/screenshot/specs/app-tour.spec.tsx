import { render, waitFor, within } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { twPutTiddler, twReloadWikiStore } from "../../../src/lib/api";
import { captureDocument } from "../capture";

// A tour of the main screens on a wiki with believable notes. The captures are the
// feature walkthrough for tiddly.app and the before/after set for theme changes.
const viewport = { width: 1440, height: 900 };
const md = "text/x-markdown";
const placeholder = "Search, jump, or run a command…";

it("captures the app tour in light and dark", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, iframeWin, user } = await wiki.open();

  // The wiki selector shows $:/SiteTitle; without it, it shows the temp folder's name.
  await twPutTiddler("$:/SiteTitle", { text: "Field notes" });
  await twPutTiddler("Reading list", {
    type: md,
    tags: "books",
    text: "Started *The Dispossessed*. Notes go in [[Le Guin]].\n\n## Next up\n\n- [x] The Left Hand of Darkness\n- [ ] Piranesi\n- [ ] A Psalm for the Wild-Built",
  });
  await twPutTiddler("Le Guin", { type: md, tags: "books people", text: "Ursula K. Le Guin. See [[Reading list]]." });
  await twPutTiddler("Garden plan", { type: md, tags: "home", text: "Tomatoes along the south fence.\n\n- [ ] Order seeds\n- [ ] Fix the gate" });
  // Three saves give the history panel real versions to compare.
  await twPutTiddler("Trip notes", { type: md, text: "# Lisbon\n\nBook the tram tour." });
  await twPutTiddler("Trip notes", { type: md, text: "# Lisbon\n\nBooked the tram tour." });
  await twPutTiddler("Trip notes", { type: md, text: "# Lisbon\n\nBooked the tram tour for Friday." });
  await twReloadWikiStore();
  for (const title of ["$:/SiteTitle", "Reading list", "Le Guin", "Garden plan", "Trip notes"]) {
    await waitForTiddlerSynced(iframeWin, title);
  }

  await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
  await iframeQueries.findByText("Notes", { selector: "h2" });
  await iframeQueries.findAllByText("Reading list");
  await captureDocument(iframeDoc, {
    name: "tour-01-home",
    viewport,
    expectations: [
      "The sidebar lists Home, Inbox, Journal, All, Calendar and Workflows, with Home active.",
      "The Home page shows a Notes card with Reading list, Garden plan and Trip notes.",
    ],
  });

  await user.keyboard("{Meta>}k{/Meta}");
  const search = await iframeQueries.findByPlaceholderText(placeholder);
  await user.type(search, "read");
  await iframeQueries.findAllByText("Reading list");
  await captureDocument(iframeDoc, {
    name: "tour-02-palette",
    viewport,
    expectations: [
      "A command palette floats over the page with 'read' typed in its search field.",
      "Reading list is a result in the palette.",
    ],
  });

  await user.click(await iframeQueries.findByRole("option", { name: /^Reading list/ }));
  const readingFrame = await waitFor(() => {
    const frame = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Reading list"]') as HTMLElement | null;
    expect(frame).toBeTruthy();
    return frame as HTMLElement;
  }, { timeout: 15000 });
  await waitFor(() => expect(readingFrame.textContent).toContain("Piranesi"));
  await captureDocument(iframeDoc, {
    name: "tour-03-note",
    viewport,
    expectations: [
      "The Reading list note is open as a card with a 'Next up' heading and a checklist.",
      "The first checklist item is ticked and the other two are not.",
    ],
  });

  await user.keyboard("{Meta>}k{/Meta}");
  await user.type(await iframeQueries.findByPlaceholderText(placeholder), "Trip notes");
  await user.click(await iframeQueries.findByRole("option", { name: /^Trip notes/ }));
  const tripFrame = await waitFor(() => {
    const frame = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Trip notes"]') as HTMLElement | null;
    expect(frame?.querySelector('button[title="Version history"]')).toBeTruthy();
    return frame as HTMLElement;
  }, { timeout: 15000 });
  await user.click(tripFrame.querySelector('button[title="Version history"]') as HTMLButtonElement);
  await iframeQueries.findByText(/Version history · Trip notes/i);
  await iframeQueries.findAllByText("Booked the tram tour for Friday.");
  await captureDocument(iframeDoc, {
    name: "tour-04-history",
    viewport,
    expectations: [
      "A version history dialog lists three saved versions on the left.",
      "The right pane shows the newest version as rich text with a Lisbon heading.",
    ],
  });

  // The middle version against its predecessor: only the changed characters are marked.
  const versions = within(iframeQueries.getByRole("list", { name: "Versions" })).getAllByRole("button");
  await user.click(versions[1]);
  await user.click(await iframeQueries.findByRole("button", { name: "Changes" }));
  await iframeQueries.findAllByText("Lisbon");
  await captureDocument(iframeDoc, {
    name: "tour-04b-diff",
    viewport,
    expectations: ["The Changes tab marks only the edited characters between two versions of Trip notes."],
  });
  await user.keyboard("{Escape}");
  await waitFor(() => expect(iframeQueries.queryByText(/Version history · Trip notes/i)).toBeNull());

  await user.click(await iframeQueries.findByRole("button", { name: "Calendar view" }));
  await waitFor(() => expect(iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title$="CalendarView"]')).toBeTruthy(), { timeout: 15000 });
  await captureDocument(iframeDoc, {
    name: "tour-05-calendar",
    viewport,
    expectations: ["The Calendar view shows a month grid for the current month."],
  });

  await twPutTiddler("Daily journal page", {
    tags: "$:/tags/Workflow",
    type: "application/json",
    "workflow-enabled": "yes",
    "workflow-trigger": "daily",
    "workflow-daily-time": "08:30",
    text: JSON.stringify({ actions: [{ type: "createTiddler", title: "Journal {{date}}", tags: "journal" }] }),
  });
  await twReloadWikiStore();
  // The shell's own nudge (also sent after a drag-and-drop import) syncs without waiting for the next poll.
  iframeWin.postMessage({ type: "tiddly:tiddlers-imported" }, "*");
  await waitFor(() => expect((iframeWin as Window & { $tw?: { wiki?: { getTiddler(t: string): unknown } } }).$tw?.wiki?.getTiddler("Daily journal page")).toBeTruthy(), { timeout: 15000 });
  await user.click(await iframeQueries.findByRole("button", { name: "Workflows view" }));
  await iframeQueries.findAllByText("Daily journal page");
  await captureDocument(iframeDoc, {
    name: "tour-06-workflows",
    viewport,
    expectations: ["The Workflows view lists 'Daily journal page' with a daily trigger."],
  });

  await user.click(await iframeQueries.findByRole("button", { name: "Switch to dark" }));
  await waitFor(() => expect(iframeDoc.documentElement.classList.contains("dark")).toBe(true));
  await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
  await iframeQueries.findByText("Notes", { selector: "h2" });
  await captureDocument(iframeDoc, {
    name: "tour-07-home-dark",
    viewport,
    expectations: [
      "The same Home page in dark mode: a dark ground with light text.",
      "Every label and card stays readable, with no light-mode panels left behind.",
    ],
  });

  await user.keyboard("{Meta>}k{/Meta}");
  await user.type(await iframeQueries.findByPlaceholderText(placeholder), "Reading list");
  await user.click(await iframeQueries.findByRole("option", { name: /^Reading list/ }));
  await waitFor(() => expect(iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Reading list"]')).toBeTruthy(), { timeout: 15000 });
  await captureDocument(iframeDoc, {
    name: "tour-08-note-dark",
    viewport,
    expectations: ["The Reading list note in dark mode, with a readable checklist and links."],
  });

  wiki.disposeWikiShellIframe();
}, 180000);
