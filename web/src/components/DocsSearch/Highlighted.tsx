import type { ReactNode } from "react";
import { highlights } from "../../lib/docs-search";

export const Highlighted = ({ text }: { text: string }): ReactNode =>
  highlights(text).map((part, i) => (part.hit ? <mark key={i}>{part.text}</mark> : part.text));
