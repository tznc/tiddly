//@ lean-module srs-core

/**
 * Pure spaced-repetition helpers: FSRS scheduling (via ts-fsrs), card state stored as
 * `$:/srs/state/<cardId>` tiddler fields, the due queue and the JSON-lines review log.
 * Kept free of `$tw` so it can be unit-tested in Node. "now" is always passed in.
 */
import { createEmptyCard, fsrs, generatorParameters, Rating, State, type Card, type Grade } from "ts-fsrs";

export const SRS_STATE_PREFIX = "$:/srs/state/" as const;
export const SRS_LOG_PREFIX = "$:/srs/log/" as const;
export const SRS_REVIEW_VIEW_TITLE = "$:/plugins/tiddly-app-srs/ui/ReviewView" as const;

export type SrsGrade = "again" | "hard" | "good" | "easy";
export type SrsPhase = "new" | "learning" | "review" | "relearning";

export interface CardState {
  due: Date;
  stability: number;
  difficulty: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  phase: SrsPhase;
  lastReview?: Date;
}

export interface GradeEntry {
  grade: SrsGrade;
  reviewedAt: string;
  phaseBefore: SrsPhase;
  due: string;
}

export interface ReviewLogEntry extends GradeEntry {
  cardId: string;
}

export interface StoredCard {
  cardId: string;
  /** Title of the tiddler the card comes from. */
  source: string;
  state: CardState;
}

export interface GradeOptions {
  /** Target probability of recall when a card comes due (FSRS desired retention). */
  retention?: number;
  /** Spread due dates slightly so cards learned together don't stay together. */
  fuzz?: boolean;
}

const GRADE_TO_RATING: Record<SrsGrade, Grade> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

const STATE_TO_PHASE: Record<State, SrsPhase> = {
  [State.New]: "new",
  [State.Learning]: "learning",
  [State.Review]: "review",
  [State.Relearning]: "relearning",
};

const PHASE_TO_STATE: Record<SrsPhase, State> = {
  new: State.New,
  learning: State.Learning,
  review: State.Review,
  relearning: State.Relearning,
};

const pad = (value: number, width = 2) => String(value).padStart(width, "0");

/** TiddlyWiki's stored date form: UTC `YYYYMMDDHHMMSSmmm`. */
export function stringifyTwDate(date: Date): string {
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}` +
    pad(date.getUTCMilliseconds(), 3)
  );
}

export function parseTwDate(value: string | undefined | null): Date | null {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{3})?$/.exec(value ?? "");
  if (!match) return null;
  const [, y, mo, d, h, mi, s, ms] = match;
  return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s, ms ? +ms : 0));
}

function toFsrsCard(state: CardState): Card {
  return {
    due: state.due,
    stability: state.stability,
    difficulty: state.difficulty,
    scheduled_days: state.scheduledDays,
    learning_steps: state.learningSteps,
    reps: state.reps,
    lapses: state.lapses,
    state: PHASE_TO_STATE[state.phase],
    last_review: state.lastReview,
  } as Card;
}

function fromFsrsCard(card: Card): CardState {
  const state: CardState = {
    due: new Date(card.due),
    stability: card.stability,
    difficulty: card.difficulty,
    scheduledDays: card.scheduled_days,
    learningSteps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    phase: STATE_TO_PHASE[card.state],
  };
  if (card.last_review) state.lastReview = new Date(card.last_review);
  return state;
}

export function newCardState(now: Date): CardState {
  return fromFsrsCard(createEmptyCard(now));
}

export function gradeCard(
  state: CardState,
  grade: SrsGrade,
  now: Date,
  options: GradeOptions = {},
): { state: CardState; entry: GradeEntry } {
  const scheduler = fsrs(
    generatorParameters({ request_retention: options.retention ?? 0.9, enable_fuzz: options.fuzz ?? true }),
  );
  const next = fromFsrsCard(scheduler.next(toFsrsCard(state), now, GRADE_TO_RATING[grade]).card);
  return {
    state: next,
    entry: { grade, reviewedAt: now.toISOString(), phaseBefore: state.phase, due: next.due.toISOString() },
  };
}

export function isDue(state: CardState, now: Date): boolean {
  return state.due.getTime() <= now.getTime();
}

export function stateTitle(cardId: string): string {
  return `${SRS_STATE_PREFIX}${cardId}`;
}

/** Tiddler fields (all strings, as TiddlyWiki stores them) for a card's state tiddler. */
export function toStateFields(cardId: string, source: string, state: CardState): Record<string, string> {
  const fields: Record<string, string> = {
    title: stateTitle(cardId),
    "srs-card": cardId,
    "srs-source": source,
    "srs-due": stringifyTwDate(state.due),
    "srs-phase": state.phase,
    "srs-stability": String(state.stability),
    "srs-difficulty": String(state.difficulty),
    "srs-scheduled-days": String(state.scheduledDays),
    "srs-learning-steps": String(state.learningSteps),
    "srs-reps": String(state.reps),
    "srs-lapses": String(state.lapses),
  };
  if (state.lastReview) fields["srs-last-review"] = stringifyTwDate(state.lastReview);
  return fields;
}

const PHASES = new Set<string>(["new", "learning", "review", "relearning"]);

function numberField(fields: Record<string, unknown>, name: string): number {
  const value = Number(fields[name] ?? 0);
  return Number.isFinite(value) ? value : 0;
}

/** Reads a state tiddler's fields; null when they don't describe a card state. */
export function fromStateFields(fields: Record<string, unknown>): StoredCard | null {
  const cardId = typeof fields["srs-card"] === "string" ? fields["srs-card"] : "";
  const due = parseTwDate(fields["srs-due"] as string | undefined);
  const phase = String(fields["srs-phase"] ?? "");
  if (!cardId || !due || !PHASES.has(phase)) return null;
  const state: CardState = {
    due,
    stability: numberField(fields, "srs-stability"),
    difficulty: numberField(fields, "srs-difficulty"),
    scheduledDays: numberField(fields, "srs-scheduled-days"),
    learningSteps: numberField(fields, "srs-learning-steps"),
    reps: numberField(fields, "srs-reps"),
    lapses: numberField(fields, "srs-lapses"),
    phase: phase as SrsPhase,
  };
  const lastReview = parseTwDate(fields["srs-last-review"] as string | undefined);
  if (lastReview) state.lastReview = lastReview;
  return { cardId, source: String(fields["srs-source"] ?? ""), state };
}

type QueueCard = { state: { phase: SrsPhase } };

/** Cards already in review or learning, then at most `newLimit` new cards. */
function newCardsLast<T extends QueueCard>(due: T[], newLimit: number): T[] {
  //@ verify
  //@ type newLimit nat
  //@ ensures reviewed(\result) === reviewed(due)
  //@ ensures newCards(\result) === firstNewCards(due, newLimit)
  const seen = due.filter((card) => card.state.phase !== "new");
  const fresh = due.filter((card) => card.state.phase === "new").slice(0, newLimit);
  return [...seen, ...fresh];
}

/**
 * Cards due at `now`: cards already in review/learning first (oldest due first),
 * then new cards up to `newLimit`.
 */
export function dueQueue<T extends StoredCard>(cards: T[], now: Date, options: { newLimit?: number } = {}): T[] {
  const due = cards
    .filter((card) => isDue(card.state, now))
    .sort((a, b) => a.state.due.getTime() - b.state.due.getTime());
  return newCardsLast(due, options.newLimit ?? due.length);
}

/** One review-log tiddler per local day, so the daily limit on new cards resets at local midnight. */
export function logTitle(now: Date): string {
  return `${SRS_LOG_PREFIX}${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function appendLogEntry(text: string, entry: ReviewLogEntry): string {
  const base = text && !text.endsWith("\n") ? `${text}\n` : text;
  return `${base}${JSON.stringify(entry)}\n`;
}

export function parseLog(text: string): Partial<ReviewLogEntry>[] {
  const entries: Partial<ReviewLogEntry>[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line) as Partial<ReviewLogEntry>);
    } catch {
      continue;
    }
  }
  return entries;
}
