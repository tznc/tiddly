// The Flashcards plugin's card (../src/wiki/plugins/tiddly-srs), aliased in plugins/app-shell.ts.
// As for the UI kit, the site does not type-check against the repository root's React.
declare module "@tiddly/srs/review-card" {
  import type { CardState, SrsGrade } from "@tiddly/srs/srs-core";
  export const ReviewCard: import("react").FC<{
    question: string;
    answer: string;
    from: string;
    state: CardState;
    now?: Date;
    onGrade: (grade: SrsGrade) => void;
  }>;
}

declare module "@tiddly/srs/srs-core" {
  export type SrsGrade = "again" | "hard" | "good" | "easy";
  export type CardState = { due: Date; phase: string };
  export const newCardState: (now: Date) => CardState;
  export const gradeCard: (
    state: CardState,
    grade: SrsGrade,
    now: Date,
    options?: { fuzz?: boolean },
  ) => { state: CardState };
}

declare module "@tiddly/srs/deck" {
  export const formatInterval: (from: Date, to: Date) => string;
}

/** The text of the plugin's stylesheet tiddler, with its header. */
declare module "@tiddly/srs-styles" {
  const tid: string;
  export default tid;
}
