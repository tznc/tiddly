import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeAnkiCard {
  id: string;
  deck: string;
  question: string;
  answer: string;
  queue: "new" | "review";
}

export interface FakeAnki {
  url: string;
  cards: FakeAnkiCard[];
  answers: { cardId: string; rating: string }[];
  media: Record<string, string>;
  close: () => Promise<void>;
}

const RATINGS = [
  ["again", "1m"],
  ["hard", "6m"],
  ["good", "10m"],
  ["easy", "4d"],
] as const;

/**
 * A stand-in for AnkiConnect v1: an in-memory collection served as JSON-RPC at `/api/v1`.
 * Answered cards leave the due queue. Set `TIDDLY_ANKICONNECT_URL` to `url` to use it.
 */
export async function startFakeAnki(cards: FakeAnkiCard[], media: Record<string, string> = {}): Promise<FakeAnki> {
  const answered = new Set<string>();
  const answers: FakeAnki["answers"] = [];
  let token = 0;
  const due = (deck: string) => cards.filter((card) => card.deck.startsWith(deck) && !answered.has(card.id));
  const methods: Record<string, (params: Record<string, unknown>) => unknown> = {
    "profiles.getActive": () => ({ name: "Fake Anki" }),
    "decks.list": () =>
      [...new Set(cards.map((card) => card.deck))].map((name, index) => ({
        id: String(index + 1),
        name,
        kind: "normal",
        presetId: "1",
      })),
    "decks.getCounts": (params) => {
      const name = (params.deck as { name: string }).name;
      const deckCards = due(name);
      return {
        deckId: "1",
        new: deckCards.filter((card) => card.queue === "new").length,
        learning: 0,
        review: deckCards.filter((card) => card.queue === "review").length,
        total: cards.length,
      };
    },
    "cards.search": (params) => {
      const query = String(params.query);
      const deck = /^"deck:(.*?)"/.exec(query)?.[1] ?? "";
      const queue = query.includes("is:new") ? "new" : "review";
      return {
        ids: due(deck)
          .filter((card) => card.queue === queue)
          .map((card) => card.id),
        nextCursor: null,
      };
    },
    "cards.render": (params) => {
      const card = cards.find((candidate) => candidate.id === params.id)!;
      return {
        cardId: card.id,
        questionHtml: card.question,
        answerHtml: `${card.question}<hr id=answer>${card.answer}`,
        css: ".card { font-family: serif; }",
      };
    },
    "scheduling.predict": (params) => {
      token += 1;
      return {
        cardId: params.cardId,
        source: "scheduler",
        stateToken: `token-${token}`,
        answers: RATINGS.map(([rating, label]) => ({ rating, label, interval: { value: 1, unit: "days" } })),
      };
    },
    "scheduling.answer": (params) => {
      answered.add(String(params.cardId));
      answers.push({ cardId: String(params.cardId), rating: String(params.rating) });
      return { cardId: params.cardId, reviewId: String(answers.length), scheduling: {} };
    },
    "media.get": (params) => ({ filename: params.filename, data: media[String(params.filename)] ?? "" }),
  };

  const server: Server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      const { id, method, params } = JSON.parse(body) as {
        id: number;
        method: string;
        params: Record<string, unknown>;
      };
      const handler = methods[method];
      const reply = handler
        ? { jsonrpc: "2.0", id, result: handler(params) }
        : { jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown method ${method}` } };
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(reply));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    cards,
    answers,
    media,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
