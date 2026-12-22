import { useId, useState, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { formatAnswers, type OptionsQuestion, type QuestionAnswer } from "./options";

const OTHER = "\u0000other";

interface Choice {
  selected: string[];
  other: string;
}

const isAnswered = (choice: Choice) =>
  choice.selected.some((value) => value !== OTHER) || (choice.selected.includes(OTHER) && choice.other.trim() !== "");

const toAnswer = (choice: Choice): QuestionAnswer => ({
  selected: choice.selected.filter((value) => value !== OTHER),
  other: choice.selected.includes(OTHER) ? choice.other : "",
});

interface OptionsCardProps {
  questions: OptionsQuestion[];
  disabled: boolean;
  onSubmit: (answer: string) => void;
}

const EMPTY: Choice = { selected: [], other: "" };

/** The agent's questions, one at a time: radios, checkboxes, an optional free-text "Other", Back / Skip / Next. */
export function OptionsCard({ questions, disabled, onSubmit }: OptionsCardProps): ReactElement {
  const groupId = useId();
  const [step, setStep] = useState(0);
  const [choices, setChoices] = useState<Choice[]>(() => questions.map(() => EMPTY));
  const question = questions[step];
  const choice = choices[step];
  const last = step === questions.length - 1;
  const setChoice = (change: (current: Choice) => Choice) =>
    setChoices((prev) => prev.map((entry, i) => (i === step ? change(entry) : entry)));
  const toggle = (value: string) =>
    setChoice((current) => ({
      ...current,
      selected: question.multiple
        ? current.selected.includes(value)
          ? current.selected.filter((entry) => entry !== value)
          : [...current.selected, value]
        : [value],
    }));
  const advance = (next: Choice[]) => {
    if (last) onSubmit(formatAnswers(questions, next.map(toAnswer)));
    else setStep(step + 1);
  };
  const skip = () => {
    const next = choices.map((entry, i) => (i === step ? EMPTY : entry));
    setChoices(next);
    advance(next);
  };
  const entries = [
    ...question.options.map((option) => ({ ...option, value: option.label })),
    ...(question.allowOther ? [{ label: "Other", description: undefined, value: OTHER }] : []),
  ];

  return (
    <Card className="mt-2 text-[12px]">
      <CardContent className="space-y-2 p-2.5">
        <fieldset className="space-y-1" disabled={disabled}>
          <legend className="mb-1 flex w-full items-baseline justify-between gap-2 font-medium">
            <span>{question.question}</span>
            {questions.length > 1 && (
              <span className="shrink-0 text-[11px] font-normal text-muted-foreground">
                {step + 1} of {questions.length}
              </span>
            )}
          </legend>
          {entries.map((option) => (
            <label className="flex cursor-pointer items-start gap-2" key={option.value}>
              <input
                checked={choice.selected.includes(option.value)}
                className="mt-[3px]"
                name={`${groupId}-${step}`}
                onChange={() => toggle(option.value)}
                type={question.multiple ? "checkbox" : "radio"}
              />
              <span>
                {option.label}
                {option.description && (
                  <span className="block text-[11px] text-muted-foreground">{option.description}</span>
                )}
              </span>
            </label>
          ))}
          {choice.selected.includes(OTHER) && (
            <Input
              className="h-7 text-xs"
              onChange={(event) => setChoice((current) => ({ ...current, other: event.target.value }))}
              placeholder="Type your own answer"
              value={choice.other}
            />
          )}
        </fieldset>
        <div className="flex items-center gap-1.5">
          {questions.length > 1 && (
            <Button
              className="px-2 py-1 text-xs"
              disabled={disabled || step === 0}
              onClick={() => setStep(step - 1)}
              type="button"
              variant="ghost"
            >
              Back
            </Button>
          )}
          <Button
            className="ml-auto px-2 py-1 text-xs"
            disabled={disabled}
            onClick={skip}
            type="button"
            variant="ghost"
          >
            Skip
          </Button>
          <Button
            className="px-2 py-1 text-xs"
            disabled={disabled || !isAnswered(choice)}
            onClick={() => advance(choices)}
            type="button"
          >
            {last ? "Submit" : "Next"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
