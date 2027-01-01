import type { ReactNode } from "react";
import PreviewFrame from "@site/src/components/KitPlayground/PreviewFrame";

export interface FlashcardsProps {
  /** Names the note the cards come from. */
  from: string;
  /** Each side is HTML. */
  cards: { question: string; answer: string }[];
}

/** Flashcards to reveal and grade on a docs page. Nothing is saved. */
export default function FlashcardExample({ title, ...props }: FlashcardsProps & { title: string }): ReactNode {
  return <PreviewFrame title={title} code={`<Flashcards {...${JSON.stringify(props)}} />`} bordered />;
}
