// A scripted stand-in for the agent CLI, so the demo records the real app
// without a model or an API key. It answers the two prompts the demo sends
// with fixed notes and speaks the CLI's stream-json, which the app parses as
// it would a real run (src-tauri/src/ai.rs).
import { fileName } from "./seed.ts";

/** What the demo asks the agent, after the landing page's example. */
export const ASK = "Summarise the journal into a note called Week 50. Link each entry and list the follow-ups.";
/** The brief of the board's task card. */
export const TASK = "Write a note for each book on the Reading list that has none yet, linked back to it.";

type Write = { title: string; tags?: string; text: string };
export type Run = { reads: string[]; writes: Write[]; reply: string };

const WEEK_50: Write = {
  title: "Week 50",
  tags: "Journal",
  text: `!! Entries

* [[Journal 9 December]]: lunch with [[Ana]], who lent me [[Piranesi]].
* [[Journal 10 December]]: book club moved to Thursday.
* [[Journal 11 December]]: started the [[Anarres glossary]].

!! Follow-ups

* Give [[Piranesi]] back to [[Ana]] by Friday.
* Finish chapters 1 to 4 of [[The Dispossessed]] before Thursday.
* Ask Ana about [[A Psalm for the Wild-Built]].`,
};

const BOOKS: Write[] = [
  { title: "The Left Hand of Darkness", tags: "books", text: "By [[Le Guin]]. Next up on the [[Reading list]]." },
  {
    title: "A Psalm for the Wild-Built",
    tags: "books",
    text: "By Becky Chambers. On the [[Reading list]]; ask [[Ana]] about it.",
  },
];

/** The scripted run for `prompt`: what it reads, what it writes and what it replies. */
export function runFor(prompt: string): Run {
  if (prompt.includes("Week 50"))
    return {
      reads: ["Journal 9 December", "Journal 10 December", "Journal 11 December"],
      writes: [WEEK_50],
      reply: "I wrote **Week 50**. It links the three journal entries and lists three follow-ups.",
    };
  if (prompt.includes("Reading list"))
    return {
      reads: ["Reading list"],
      writes: BOOKS,
      reply: `I wrote notes for ${BOOKS.map((b) => `**${b.title}**`).join(" and ")}, each linked back to the Reading list.`,
    };
  return { reads: [], writes: [], reply: "This demo agent only knows the demo's two tasks." };
}

export const tidFile = (w: Write) =>
  `title: ${w.title}\n${w.tags ? `tags: ${w.tags}\n` : ""}type: text/vnd.tiddlywiki\n\n${w.text}\n`;
export const tidPath = (title: string) => `tiddlers/${fileName(title)}`;

/** One stdout line, the pause before it, and the note to write to disk first. */
export type Step = { line: string; pause: number; write?: Write };

/** The stream-json lines of `run`, paced like an agent at work. */
export function streamLines(run: Run): Step[] {
  const session_id = "demo-session";
  const steps: Step[] = [
    { line: JSON.stringify({ type: "system", subtype: "init", session_id, model: "demo" }), pause: 300 },
  ];
  let n = 0;
  const tool = (name: string, input: object, pause: number, write?: Write) => {
    const id = `toolu_demo_${++n}`;
    steps.push({
      line: JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } }),
      pause,
    });
    steps.push({
      line: JSON.stringify({
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false }] },
      }),
      pause: 700,
      write,
    });
  };
  for (const title of run.reads) tool("Read", { file_path: tidPath(title) }, 600);
  for (const w of run.writes) tool("Write", { file_path: tidPath(w.title), content: tidFile(w) }, 1200, w);
  for (const word of run.reply.split(/(?<= )/))
    steps.push({
      line: JSON.stringify({
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: word } },
      }),
      pause: 45,
    });
  steps.push({
    line: JSON.stringify({
      type: "result",
      subtype: "success",
      result: run.reply,
      is_error: false,
      session_id,
      total_cost_usd: 0,
    }),
    pause: 200,
  });
  return steps;
}
