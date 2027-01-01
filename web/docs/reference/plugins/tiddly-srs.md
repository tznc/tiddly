---
description: "Create review cards from inline pairs, definition lists, cloze deletions or whole notes."
title: "Flashcards plugin API for TiddlyWiki"
sidebar_label: "Flashcards"
---

import FlashcardExample from '@site/src/components/FlashcardExample';
import DocShot from '@site/src/components/DocShot';

# Flashcards

Create review cards from inline pairs, definition lists, cloze deletions or whole notes.

<PluginShot slug="tiddly-srs" />

**Plugin**  `$:/plugins/tiddly-srs`

**Current build** · Removing the review UI leaves card source text and identity markers. Keep them intact during a temporary migration.

## Card sources

| Input | Result |
| --- | --- |
| `Question :: Answer` | Inline pair. Include whitespace on both sides of `::`. |
| A `; question` line followed by `: answer` lines. Blank lines between them are fine. After a blank line, a `: answer` line with a reviewed `::` or cloze card stays its own card. | Definition card |
| `{{c1::hidden}}` | One card per distinct cloze number on a line. In a note from an Anki import, the answer also shows the lines below. |
| `flashcard` field set to `yes` | Title as question and body as answer |
| An outline line `Question :: Answer`, with no text on its page | Inline pair read from the title |

Cards come only from wikitext, Markdown, Org and plain text notes. Other note types, such as drawings, JSON and code, have no cards.

Code blocks, HTML comments, `<pre>`, `$$$` blocks and headings make no cards. A `::` in inline code or link text does not split a line, but a cloze there makes a card. A line with a reviewed card's `<!--srs:id-->` marker outside a ```` ``` ```` or `~~~` block keeps its cards.

## Anki decks

On desktop, select **Import Anki deck** in the review view, or drop an `.apkg` file on the window. Review progress from Anki is not imported. Cards already in this wiki keep their schedule. The web app cannot import `.apkg` files yet.

## Identity and review

`<$tiddly-srs-review/>` opens the review interface. `<$tiddly-srs-home/>` supplies the Home tile. When only Anki has cards due, the tile says how many and **Start review** opens that Anki deck. A review shows at most 20 new cards a day. When no card is due, both say how many cards come back within the hour and how many new cards wait, and a card that comes back appears when it is due. Decks use `$:/tags/tiddly-srs/Deck`. To edit or delete a deck, select it and open the menu beside it. Deleting a deck keeps its notes and review history. A card can use its note's title and fields, such as `<<currentTiddler>>` and `{{!!capital}}`. A web link on a card opens in your browser, not in place of the app.

The first review of a card in a note replaces the provisional identity of every card line there with a durable ID, in one change. An open draft of the note gets the same markers. The other cards stay new. After you review a cloze card, the other cloze cards of that line wait until the next day. Keep the `<!--srs:id-->` marker on the card's line, or the `srs-id` field of a whole-note or outline-line card, when editing; you can type after the marker. If a new card's question changes or goes away while it waits in the queue, its grade is not saved and the queue reloads. Copying the marker into a new card can conflate schedules.

## Examples

Each example shows the text of a note and the cards that it makes. The cards are live: select **Show answer**, then a grade. After a grade, a card returns at once, as if its due date had come, with its next intervals. Nothing is saved.

To use an example in your wiki, paste the text into a new note and select **Review** in the sidebar.

### Inline pair

Write one `question :: answer` pair on a line. Each line makes its own card, so this note makes two.

```text
Capital of France :: Paris
Capital of Japan :: Tokyo
```

<FlashcardExample title="Inline pair cards" from="From Capitals" cards={[{ question: "Capital of France", answer: "Paris" }, { question: "Capital of Japan", answer: "Tokyo" }]} />

### Definition card

Use a definition list for an answer of more than one line. All the `:` lines after the term go on one card.

```text
; What does ATP do?
: Stores energy
: Releases it when split
```

<FlashcardExample title="Definition card" from="From Energy" cards={[{ question: "What does ATP do?", answer: "<p>Stores energy</p><p>Releases it when split</p>" }]} />

### Cloze deletions

```text
The {{c1::Seine}} runs through {{c2::Paris}}.
```

This line makes two cards. The first hides "Seine" and shows "Paris", and the second does the reverse. The answer marks the hidden word. In your wiki, the second card waits until the next day. To hide both words on one card, use `c1` for both.

<FlashcardExample title="Cloze cards" from="From Rivers" cards={[{ question: "The <span class=\"tiddly-cloze-blank\">[...]</span> runs through Paris.", answer: "The <span class=\"tiddly-cloze-answer\">Seine</span> runs through Paris." }, { question: "The Seine runs through <span class=\"tiddly-cloze-blank\">[...]</span>.", answer: "The Seine runs through <span class=\"tiddly-cloze-answer\">Paris</span>." }]} />

### Cloze with a hint

Add `::` and a hint after the hidden text. The hint replaces the dots in the question.

```text
The {{c1::mitochondria::organelle}} makes ATP.
```

<FlashcardExample title="Cloze card with a hint" from="From Cell" cards={[{ question: "The <span class=\"tiddly-cloze-blank\">[organelle]</span> makes ATP.", answer: "The <span class=\"tiddly-cloze-answer\">mitochondria</span> makes ATP." }]} />

### Whole note

Set the `flashcard` field to `yes`. The title is the question and the whole body is the answer, with its lists and formatting.

```text
title: How do I brew pour-over coffee?
flashcard: yes

# Rinse the filter.
# Add 15 g of ground coffee.
# Pour 250 g of water at 94 °C.
```

<FlashcardExample title="Whole-note card" from="From How do I brew pour-over coffee?" cards={[{ question: "How do I brew pour-over coffee?", answer: "<ol><li>Rinse the filter.</li><li>Add 15 g of ground coffee.</li><li>Pour 250 g of water at 94 °C.</li></ol>" }]} />

### Outline line

In an outline, write the pair on a line that has no text on its own page.

```text
Boiling point of water :: 100 °C
```

<FlashcardExample title="Outline-line card" from="From an outline line" cards={[{ question: "Boiling point of water", answer: "100 °C" }]} />

### Note title and fields

A card can read its note. This note has the title `Peru` and a `capital` field set to `Lima`.

```text
What is the capital of <<currentTiddler>>? :: {{!!capital}}
```

<FlashcardExample title="Card with note fields" from="From Peru" cards={[{ question: "What is the capital of Peru?", answer: "Lima" }]} />

### Deck

A deck is a filter. In the review view, select **New deck**, then enter a name and a filter. This filter takes the cards of every note with the tag `Language`.

```text
[tag[Language]]
```

<DocShot src="tiddly-srs/deck" width={820} height={704} alt="The New deck dialog with the name Languages and the filter [tag[Language]]. It matches 2 cards in 1 note" />

After you save the deck, the review shows its cards only.

<DocShot src="tiddly-srs/deck-review" width={1512} height={466} alt="The Languages deck is selected and has 2 cards due. The card asks perro" />

### Home tile

The tile on Home counts the cards due in all notes and in each deck.

<DocShot src="tiddly-srs/home" width={772} height={360} alt="The Flashcards tile says 3 due and lists the Languages deck with 2. It has a Start review button" />

## How scheduling works

Flashcards uses FSRS-6, the sixth version of the Free Spaced Repetition Scheduler, from the [`ts-fsrs`](https://github.com/open-spaced-repetition/ts-fsrs) library. FSRS estimates how well you remember each card. A card comes due when your chance of recall falls to 90%.

### Memory state

FSRS keeps two numbers for each card:

- **Stability** is the number of days until the chance of recall falls to 90%. A higher stability gives a longer interval.
- **Difficulty** runs from 1 (easy) to 10 (hard). The stability of a difficult card grows more slowly.

The chance of recall `R` after `t` days, for a card with stability `S`, is:

```text
R = (1 + 0.98 × t / S) ^ -0.1542
```

When `t` equals `S`, `R` is 0.9. So the next interval is the stability, rounded to whole days.

### Grades

Each grade changes both numbers and sets the next due date. The buttons show the interval that each grade gives.

| Grade | Use it when | Effect on a card in review |
| --- | --- | --- |
| **Again** | You forgot the answer. | Stability falls, difficulty rises and the card returns in 10 minutes. |
| **Hard** | You remembered it with effort. | Stability grows less than with **Good**, and difficulty rises. |
| **Good** | You remembered it. | Stability grows and difficulty stays almost the same. |
| **Easy** | You remembered it at once. | Stability grows the most and difficulty falls. |

### Phases

| Phase | Meaning | What comes next |
| --- | --- | --- |
| `new` | Not reviewed yet | **Easy** gives 8 days and moves the card to `review`. Other grades start `learning`. |
| `learning` | In the short first steps of 1 and 10 minutes | **Good** on the last step, or **Easy** on any step, moves the card to `review`. |
| `review` | On intervals of a day or more | **Again** counts a lapse and moves the card to `relearning`. |
| `relearning` | Forgotten, in one 10-minute step | **Good** or **Easy** moves the card back to `review`. |

### Example schedule

This card gets **Good** each time, on the day it is due:

| Review | Stability after | Next review in |
| --- | --- | --- |
| 1 | 2.3 | 10 minutes |
| 2 | 2.3 | 2 days |
| 3 | 11.0 | 11 days |
| 4 | 46.3 | 46 days |
| 5 | 163.0 | 163 days |

If review 5 is **Again** instead, stability falls from 46.3 to 2.9. The card returns in 10 minutes. **Good** then gives 3 days, and the next **Good** gives 8 days.

Your dates can differ. The plugin adds a small random change to intervals of 3 days or more, so cards that you learn together do not stay together. The buttons show the interval without this change.

### Queue order and limits

1. Cards in `learning`, `relearning` and `review` come first, with the oldest due date first.
2. New cards follow, up to 20 a day. The limit covers all decks together and resets at local midnight.
3. After you review one cloze card of a line, the other cloze cards of that line wait until the next day. They do not use up the limit.

The 90% target, the steps, the limit and the FSRS weights have no setting. The weights are the library's defaults and are not fitted to your review history. Anki schedules the cards in Anki decks, so this section does not apply to them.

## Internals

### Stored data

| Tiddler | Content |
| --- | --- |
| The note | The card's ID, in a `<!--srs:id-->` marker or the `srs-id` field |
| `$:/srs/state/<card ID>` | The schedule of one card, in fields |
| `$:/srs/log/<YYYY-MM-DD>` | The reviews of one local day, one JSON object on each line |
| `$:/plugins/tiddly-srs/decks/<name>` | A deck: its name in `caption` and its filter in `filter` |
| `$:/state/tiddly-srs/deck` | The selected deck |

The cloze cards of a line share its marker. Each adds its number to the ID, such as `k3v9x0q2ma-c1`.

### Card state fields

This state belongs to a card with two **Good** reviews. Dates are in UTC, in the TiddlyWiki date format.

```text
title: $:/srs/state/k3v9x0q2ma
srs-card: k3v9x0q2ma
srs-source: Capitals
srs-due: 20270103091000000
srs-phase: review
srs-stability: 2.3065
srs-difficulty: 2.11121424
srs-scheduled-days: 2
srs-learning-steps: 0
srs-reps: 2
srs-lapses: 0
srs-last-review: 20270101091000000
```

`srs-source` is the note's title at the last review. The plugin finds a card by its ID, so you can rename the note. To make a card new again, delete its state tiddler.

### Review log

Each review adds one line to the log of that day:

```json
{"grade":"good","reviewedAt":"2027-01-01T09:10:00.000Z","phaseBefore":"learning","due":"2027-01-03T09:10:00.000Z","cardId":"k3v9x0q2ma"}
```

The plugin counts the lines of today with `phaseBefore` set to `new` for the daily limit. If you delete today's log, the limit starts again.

To list the cards with the most lapses, use this filter:

```text
[prefix[$:/srs/state/]!nsort[srs-lapses]limit[10]]
```

## Preserve review identity

After reviewing an inline card once, edit its answer while keeping the marker. Confirm the card retains its schedule. To make an independent copy, copy only the question and answer. For a whole-note copy omit `srs-id` and let the first review assign a new identity.

Widget module in this build — `$:/plugins/tiddly-srs/review.js`.

Additional bundled modules for inspection — `$:/plugins/tauri-shim/cloze-rule.js` (wikirule) and `$:/plugins/tauri-shim/cloze-markdown.js` (startup, for Markdown notes). They stay on while Flashcards is off and go into published interactive wikis, so notes keep their cloze words. Links and formatting inside a cloze work as in the rest of the note.

[Implementation](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-srs/cards.ts) · [Related tests](https://github.com/tznc/tiddly/blob/6aa7b4fee31c170bf33ccaaa3d61e992ee9a1cce/src/wiki/plugins/tiddly-srs/cards.test.ts) · [Version and scope](../compatibility.md#version-and-verification)

[Built-in plugin index](./index.md) · [Extension points](../plugin-api/anchors.md)
