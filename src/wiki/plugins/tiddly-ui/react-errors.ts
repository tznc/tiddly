/** The mistakes plugin authors make most, by the code that production React gives in place of a message. */
const HINTS: Record<string, string> = {
  "31": "An object cannot be shown as text. Show one of its fields instead.",
  "130": "A component used here does not exist. Check its name and its import.",
  "185": "The component keeps updating itself. Check what sets state inside useEffect.",
  "300": "Hooks must run in the same order every time. Do not call them after a return or inside a condition.",
  "301":
    "The component sets state each time it renders, so it never stops. Set state in an event handler or an effect.",
  "310": "Hooks must run in the same order every time. Do not call them after a return or inside a condition.",
  "321": "Hooks such as useState only work inside a component.",
};

export const explainError = (message: string) =>
  message.replace(/Minified React error #(\d+);.*?helpful warnings\./s, (original, code) => HINTS[code] ?? original);
