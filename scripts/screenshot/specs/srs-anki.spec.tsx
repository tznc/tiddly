import { render, waitFor } from "@testing-library/react";
import { afterAll, expect, it } from "vitest";
import App from "../../../src/App";
import { startFakeAnki } from "../../../tests/fake-anki";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const RED_SQUARE =
  "iVBORw0KGgoAAAANSUhEUgAAADAAAAAgCAIAAADbtmxLAAAAN0lEQVR4nO3OQQ0AMAgEMIQhAv+ZmLngeDSpgNabPqXiAyEhIaH0QEhISCg9EBISEkoPhISEln1NkXB533lWMgAAAABJRU5ErkJggg==";

const anki = await startFakeAnki(
  [
    {
      id: "10",
      deck: "Spanish",
      question: "<div style='font-size:28px;text-align:center'>la bandera</div>",
      answer: "<div style='text-align:center'>the flag<br><img src=\"flag.png\"></div>",
      queue: "review",
    },
    { id: "11", deck: "Spanish", question: "gato", answer: "cat", queue: "new" },
    { id: "12", deck: "Japanese", question: "犬", answer: "dog", queue: "new" },
  ],
  { "flag.png": RED_SQUARE },
);
process.env.TIDDLY_ANKICONNECT_URL = anki.url;

afterAll(async () => {
  delete process.env.TIDDLY_ANKICONNECT_URL;
  await anki.close();
});

it("captures reviewing an Anki deck through AnkiConnect", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByRole("button", { name: "Review view" }));
  await user.click(await iframeQueries.findByRole("button", { name: /Anki · Spanish/ }));
  await iframeQueries.findByLabelText("Anki card question");
  await captureDocument(iframeDoc, {
    name: "srs-anki-01-question",
    expectations: [
      "The deck chips include 'Anki · Spanish 2' (highlighted) and 'Anki · Japanese 1'.",
      "The header reads '2 due' and 'Scheduled by Anki'; the card shows 'la bandera' centred in a framed area.",
    ],
  });

  await user.keyboard(" ");
  await waitFor(() =>
    expect(iframeQueries.getByLabelText("Anki card answer").getAttribute("srcdoc")).toContain("data:image/png"),
  );
  await captureDocument(iframeDoc, {
    name: "srs-anki-02-answer",
    expectations: [
      "The card shows 'the flag' and a red image loaded from Anki's media.",
      "Grade buttons Again, Hard, Good and Easy show Anki's intervals 1m, 6m, 10m and 4d.",
    ],
  });

  await user.keyboard("3");
  await waitFor(() =>
    expect(iframeQueries.getByLabelText("Anki card question").getAttribute("srcdoc")).toContain("gato"),
  );
  await user.keyboard(" ");
  await iframeQueries.findByLabelText("Anki card answer");
  await user.keyboard("3");
  await iframeQueries.findByText("All caught up");
  await iframeQueries.findByRole("button", { name: /Anki · Spanish\s*0/ });
  expect(anki.answers.map((answer) => answer.rating)).toEqual(["good", "good"]);
  await captureDocument(iframeDoc, {
    name: "srs-anki-03-done",
    expectations: [
      "The review reads 'All caught up' and 'You reviewed 2 cards in Anki. Nothing in Spanish is due.'",
      "The 'Anki · Spanish' chip now shows 0.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
