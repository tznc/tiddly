import { render } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { openDesktopPath, twPutTiddler } from "../../../src/lib/api";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures an Org macro call next to a filtered transclusion", async () => {
  render(<App />);
  const wiki = new TestWiki();
  await openDesktopPath(wiki.rootPath);
  await twPutTiddler("$:/org-macros/greet", { tags: "$:/tags/Macro/Org", text: "Hello, ''$1''!" });
  await twPutTiddler("Apple", { tags: "x" });
  await twPutTiddler("Banana", { tags: "x" });
  await twPutTiddler("Macro note", { text: "Org: {{{greet(World)}}}\n\nTagged x: {{{ [tag[x]] }}}" });
  await twPutTiddler("Trips", { venue: "Lisbon" });
  await twPutTiddler("$:/org-macros/shout", { tags: "$:/tags/Macro/Org", text: "(eval (upcase $1))" });
  await twPutTiddler("Library note", {
    author: "Ada",
    "outline-parent": "Trips",
    text: [
      "{{{title}}} by {{{author}}}, written {{{date(%Y-%m-%d)}}}.",
      "",
      "Venue (inherited): {{{property(venue)}}}. Step {{{n}}}, step {{{n}}}, figure {{{n(fig)}}}.",
      "",
      "Lisp: {{{shout(hi)}}}",
    ].join("\n"),
  });
  const { user, iframeDoc, iframeQueries } = await wiki.open();
  await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
  await user.click(await iframeQueries.findByText("Macro note"));
  await iframeQueries.findByText("World", { selector: "strong" });
  await iframeQueries.findByText("Banana", { selector: "a" });
  await captureDocument(iframeDoc, {
    name: "org-macros-01-greet-and-filter",
    expectations: [
      "The note reads 'Org: Hello, World!' with 'World' in bold, and no '{{{greet' markup.",
      "'Tagged x:' is followed by links to Apple and Banana (the filtered transclusion still works).",
    ],
  });

  await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
  await user.click(await iframeQueries.findByText("Library note"));
  await iframeQueries.findByText(/Library note by Ada, written \d{4}-\d{2}-\d{2}\./);
  await iframeQueries.findByText(/Venue \(inherited\): Lisbon\. Step 1, step 2, figure 1\./);
  await iframeQueries.findByText("shout: (eval …) not supported");
  await captureDocument(iframeDoc, {
    name: "org-macros-02-library",
    expectations: [
      "'Library note' reads 'Library note by Ada, written <today's date as YYYY-MM-DD>.' with no '{{{' markup.",
      "The next line reads 'Venue (inherited): Lisbon. Step 1, step 2, figure 1.'",
      "'Lisp:' is followed by a small dashed badge reading 'shout: (eval …) not supported'.",
    ],
  });
  wiki.disposeWikiShellIframe();
}, 60000);
