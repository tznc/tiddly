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
  wiki.disposeWikiShellIframe();
}, 60000);
