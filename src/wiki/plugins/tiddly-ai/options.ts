export interface OptionChoice {
  label: string;
  description?: string;
}

export interface OptionsQuestion {
  question: string;
  multiple: boolean;
  allowOther: boolean;
  options: OptionChoice[];
}

export interface QuestionAnswer {
  selected: string[];
  other: string;
}

/** Appended to agent system prompts so any provider can ask the user to choose. */
export const OPTIONS_INSTRUCTIONS =
  "When you need the user to choose, end your reply with one fenced block tagged `options` holding JSON: " +
  '{"question": "...", "multiple": false, "allowOther": true, "options": [{"label": "...", "description": "..."}]} ' +
  "or a list of such objects. `multiple` allows several choices; `allowOther` adds a free-text answer. " +
  "Then stop and wait: the user's answer arrives as the next message.";

const BLOCK = /```options\s*\n([\s\S]*?)\n?```\s*$/;

const toQuestion = (raw: unknown): OptionsQuestion | null => {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.question !== "string") return null;
  const options = (Array.isArray(value.options) ? value.options : [])
    .map((option): OptionChoice | null => {
      if (typeof option === "string") return { label: option };
      if (option && typeof option === "object" && typeof (option as OptionChoice).label === "string") {
        const { label, description } = option as OptionChoice;
        return typeof description === "string" ? { label, description } : { label };
      }
      return null;
    })
    .filter((option): option is OptionChoice => option !== null);
  return {
    question: value.question,
    multiple: value.multiple === true,
    allowOther: value.allowOther !== false,
    options,
  };
};

/** Splits a trailing ```options block off an assistant reply. Malformed blocks stay as text. */
export const parseOptionsBlock = (text: string): { text: string; questions: OptionsQuestion[] } => {
  const match = BLOCK.exec(text);
  if (!match) return { text, questions: [] };
  try {
    const raw: unknown = JSON.parse(match[1]);
    const questions = (Array.isArray(raw) ? raw : [raw]).map(toQuestion);
    if (questions.length === 0 || questions.some((question) => question === null)) return { text, questions: [] };
    return { text: text.slice(0, match.index).trimEnd(), questions: questions as OptionsQuestion[] };
  } catch {
    return { text, questions: [] };
  }
};

/** The user's answers as the next prompt, one `question: choices` line per question. */
export const formatAnswers = (questions: OptionsQuestion[], answers: QuestionAnswer[]): string =>
  questions
    .map((question, index) => {
      const answer = answers[index] ?? { selected: [], other: "" };
      const choices = [...answer.selected, answer.other.trim()].filter(Boolean);
      return `${question.question}: ${choices.join(", ") || "(no answer)"}`;
    })
    .join("\n");
