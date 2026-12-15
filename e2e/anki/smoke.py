"""Checks the AnkiConnect v1 calls tiddly relies on against a running Anki.

Usage: smoke.py <port>

Expects the collection that seed.py builds. Prints one line per check and
exits 1 on the first failure.
"""

import base64
import itertools
import json
import sys
import urllib.request

from seed import BASIC_DECK, CLOZE_DECK, IMAGE_BYTES, IMAGE_NAME, PARENT_DECK, PROFILE

_ids = itertools.count(1)


class Client:
    def __init__(self, port: int) -> None:
        self.endpoint = f"http://127.0.0.1:{port}/api/v1"

    def call(self, method: str, **params):
        request_id = next(_ids)
        body = json.dumps({"jsonrpc": "2.0", "id": request_id, "method": method, "params": params})
        request = urllib.request.Request(
            self.endpoint, body.encode(), headers={"Content-Type": "application/json"}, method="POST"
        )
        with urllib.request.urlopen(request, timeout=10) as response:
            reply = json.load(response)
        if "error" in reply:
            raise AssertionError(f"{method} failed: {reply['error']}")
        return reply["result"]


def check(name: str, condition: bool, detail: object = "") -> None:
    if not condition:
        print(f"FAIL {name} {detail}")
        sys.exit(1)
    print(f"ok   {name}")


def card_ids(client: Client, query: str) -> list[str]:
    return client.call("cards.search", query=query)["ids"]


def main() -> None:
    client = Client(int(sys.argv[1]))

    active = client.call("profiles.getActive")
    check("the seeded profile is active", active["name"] == PROFILE, active)

    decks = {deck["name"] for deck in client.call("decks.list")}
    check("the fixture decks exist", {PARENT_DECK, BASIC_DECK, CLOZE_DECK} <= decks, decks)

    counts = client.call("decks.getCounts", deck={"name": PARENT_DECK})
    check("deck counts include every new card", counts["new"] == 5, counts)

    queue = client.call("scheduling.getQueue", fetchLimit=10)
    check("the queue serves the selected deck's new cards", queue["newCount"] == 5, queue)

    basic = card_ids(client, f'"deck:{BASIC_DECK}"')
    check("cards.search finds the basic cards", len(basic) == 4, basic)

    rendered = client.call("cards.render", id=card_ids(client, '"Front:Capital of France"')[0])
    check("cards.render returns the question", "Capital of France" in rendered["questionHtml"], rendered)
    check("cards.render returns the answer", "Paris" in rendered["answerHtml"], rendered)

    image = client.call("cards.render", id=card_ids(client, '"Front:Image card"')[0])
    check("image cards reference their media file", IMAGE_NAME in image["answerHtml"], image)

    script = client.call("cards.render", id=card_ids(client, '"Front:Script card"')[0])
    check("card HTML can carry scripts, so tiddly must sandbox it", "<script>" in script["answerHtml"], script)

    media = client.call("media.get", filename=IMAGE_NAME)
    check("media.get returns the stored bytes", base64.b64decode(media["data"]) == IMAGE_BYTES)

    card_id = basic[0]
    prediction = client.call("scheduling.predict", cardId=card_id)
    ratings = [answer["rating"] for answer in prediction["answers"]]
    check("scheduling.predict offers all four ratings", ratings == ["again", "hard", "good", "easy"], ratings)

    answer = client.call(
        "scheduling.answer", cardId=card_id, rating="good", stateToken=prediction["stateToken"], elapsedMs=1500
    )
    check("scheduling.answer records a review", answer["reviewId"] is not None, answer)
    check("the answered card has left the new queue", answer["scheduling"]["type"] != "new", answer)

    stale = client.call("scheduling.predict", cardId=card_id)
    check("a fresh prediction gives a new state token", stale["stateToken"] != prediction["stateToken"])

    after = client.call("decks.getCounts", deck={"name": PARENT_DECK})
    check("deck counts reflect the answer", after["new"] == 4, after)


if __name__ == "__main__":
    main()
