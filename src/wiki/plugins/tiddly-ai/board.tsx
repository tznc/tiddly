import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import { Ellipsis } from "lucide-react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { cn } from "../lib/utils";
import { stringifyTwList } from "../shared-tags";
import { Kanban } from "../tiddly-board/kanban";
import type { AiProvider } from "./client";
import {
  allowRun,
  ARCHIVED_FIELD,
  blockedBy,
  compareTasks,
  mayRun,
  readReplies,
  readTasks,
  setTaskFields,
  TASK_PRIORITIES,
  titleTaken,
  type BoardWiki,
  type CardReply,
  type TaskCard,
  type TaskPriority,
  type TaskStatus,
} from "./coordinator";
import { AGENT_TASK_TAG, type TiddlerConstructor } from "./orchestrator";

export const BOARD_VIEW_TITLE = "$:/plugins/tiddly-ai/ui/BoardView";

/** `dropStatus` is what a card moved into the column gets; Running has none, as only the coordinator starts a card. */
const COLUMNS: { name: string; statuses: TaskStatus[]; dropStatus?: TaskStatus }[] = [
  { name: "Todo", statuses: ["todo"], dropStatus: "todo" },
  { name: "Running", statuses: ["running"] },
  { name: "Needs input", statuses: ["needs-input"], dropStatus: "needs-input" },
  { name: "Done", statuses: ["done", "failed"], dropStatus: "done" },
];
const columnId = (name: string) => name.toLowerCase().replace(/\s+/g, "-");
const PRIORITY_NAMES: Record<TaskPriority, string> = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" };
const today = () => new Date().toLocaleDateString("en-CA");

interface CardActions {
  onOpen: () => void;
  onAnswer?: () => void;
  onRetry: () => void;
  onStart: () => void;
  onMove: (status: TaskStatus) => void;
  onArchive: () => void;
  onFields: (fields: Record<string, unknown>) => void;
}

function CardMenu({
  task,
  onMove,
  onArchive,
  onFields,
}: { task: TaskCard } & Pick<CardActions, "onMove" | "onArchive" | "onFields">): ReactElement {
  const [open, setOpen] = useState(false);
  const [labels, setLabels] = useState(task.labels.join(", "));
  const item = "w-full justify-start px-2 py-1 text-xs";
  const act = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <Button aria-label={`Card actions for ${task.title}`} size="icon" type="button" variant="ghost">
          <Ellipsis aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 space-y-1 p-1">
        <Tabs className="w-full">
          {TASK_PRIORITIES.map((priority) => (
            <TabsTrigger
              active={task.priority === priority}
              key={priority}
              onClick={() => onFields({ "agent-priority": task.priority === priority ? "" : priority })}
              type="button"
            >
              {PRIORITY_NAMES[priority]}
            </TabsTrigger>
          ))}
        </Tabs>
        <Input
          aria-label="Labels"
          className="h-7 text-xs"
          onChange={(e) => setLabels(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            onFields({
              "agent-labels": stringifyTwList(
                labels
                  .split(",")
                  .map((label) => label.trim())
                  .filter(Boolean),
              ),
            });
          }}
          placeholder="Labels, comma separated"
          value={labels}
        />
        <Input
          aria-label="Due date"
          className="h-7 text-xs"
          onChange={(e) => onFields({ "agent-due": e.target.value })}
          type="date"
          value={task.due}
        />
        {COLUMNS.filter((column) => column.dropStatus && !column.statuses.includes(task.status)).map((column) => (
          <Button
            className={item}
            key={column.name}
            onClick={act(() => onMove(column.dropStatus!))}
            type="button"
            variant="ghost"
          >
            Move to {column.name}
          </Button>
        ))}
        <Button className={item} onClick={act(onArchive)} type="button" variant="ghost">
          Archive
        </Button>
      </PopoverContent>
    </Popover>
  );
}

interface AgentBoardProps {
  wiki: BoardWiki;
  Tiddler: TiddlerConstructor;
  navigate: (title: string) => void;
  /** Shows the chat that can take a card's answer. False when there is none, and the note opens instead. */
  onAnswer?: (title: string) => boolean;
}

function CardThread({ task, replies }: { task: TaskCard; replies: CardReply[] }): ReactElement | null {
  const [open, setOpen] = useState(false);
  if (replies.length === 0) return null;
  return (
    <div>
      <Button
        aria-expanded={open}
        className="px-1.5 py-0 text-[11px]"
        onClick={() => setOpen(!open)}
        type="button"
        variant="ghost"
      >
        Thread ({replies.length})
      </Button>
      {open && (
        <ul aria-label={`Thread for ${task.title}`} className="mt-1 space-y-1 border-l border-border pl-2">
          {replies.map((reply) => (
            <li className="whitespace-pre-wrap" key={reply.title}>
              <span className="font-medium">{reply.author}:</span> {reply.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TaskCardView({
  task,
  blocked,
  queued,
  replies,
  onOpen,
  onAnswer,
  onRetry,
  onStart,
  onMove,
  onArchive,
  onFields,
}: { task: TaskCard; blocked: string[]; queued: boolean; replies: CardReply[] } & CardActions): ReactElement {
  const detail = task.result || task.brief;
  const overdue = Boolean(task.due) && task.due < today() && task.status !== "done";
  return (
    <div className="space-y-1 p-2.5">
      <div className="flex items-center gap-1.5">
        <button
          className="min-w-0 flex-1 truncate text-left font-medium hover:underline"
          onClick={onOpen}
          type="button"
        >
          {task.title}
        </button>
        <CardMenu onArchive={onArchive} onFields={onFields} onMove={onMove} task={task} />
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {task.owner ? (
          <Badge aria-label={`Owned by ${task.owner}`} className="bg-primary/10">
            {task.owner}
          </Badge>
        ) : (
          <Badge>{task.provider === "codex" ? "Codex" : "Claude"}</Badge>
        )}
        {task.priority && (
          <Badge className={cn(task.priority === "urgent" && "text-destructive")}>
            {PRIORITY_NAMES[task.priority]}
          </Badge>
        )}
        {task.labels.map((label) => (
          <Badge className="bg-muted" key={label}>
            {label}
          </Badge>
        ))}
        {task.due && (
          <span className={cn("text-[11px] text-muted-foreground", overdue && "text-destructive")}>
            {overdue ? "Overdue" : "Due"} {task.due}
          </span>
        )}
      </div>
      {task.status === "todo" && blocked.length > 0 && (
        <p className="text-[11px] text-muted-foreground">Waiting on {blocked.join(", ")}</p>
      )}
      {task.status === "todo" && blocked.length === 0 && queued && (
        <p className="text-[11px] text-muted-foreground">Queued</p>
      )}
      {detail && (
        <p className={cn("line-clamp-3 text-muted-foreground", task.status === "failed" && "text-destructive")}>
          {detail}
        </p>
      )}
      <CardThread replies={replies} task={task} />
      {task.status === "needs-input" && onAnswer && (
        <Button className="px-2 py-0.5 text-[11px]" onClick={onAnswer} type="button" variant="default">
          Answer
        </Button>
      )}
      {task.status === "failed" && (
        <Button className="px-2 py-0.5 text-[11px]" onClick={onRetry} type="button" variant="ghost">
          Retry
        </Button>
      )}
      {task.status === "todo" && !task.owner && !queued && (
        <Button className="px-2 py-0.5 text-[11px]" onClick={onStart} type="button" variant="default">
          Start
        </Button>
      )}
    </div>
  );
}

/** The agents' board: their task cards by status. Adding a card hands it to a subagent. */
export function AgentBoard({ wiki, Tiddler, navigate, onAnswer }: AgentBoardProps): ReactElement {
  const [, setVersion] = useState(0);
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [taken, setTaken] = useState(false);
  const [provider, setProvider] = useState<AiProvider>("claude");
  const [labelFilter, setLabelFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | null>(null);
  // Cards change outside React (the coordinator, agents editing .tid files), so re-read on every wiki change.
  useEffect(() => {
    const onChange = () => setVersion((version) => version + 1);
    wiki.addEventListener?.("change", onChange);
    return () => wiki.removeEventListener?.("change", onChange);
  }, [wiki]);
  const needle = labelFilter.trim().toLowerCase();
  const allTasks = readTasks(wiki);
  const tasks = allTasks
    .filter((task) => !needle || task.labels.some((label) => label.toLowerCase().includes(needle)))
    .filter((task) => !priorityFilter || task.priority === priorityFilter)
    .sort(compareTasks);
  const write = (taskTitle: string, fields: Record<string, unknown>) => {
    setTaskFields(wiki, Tiddler, taskTitle, fields);
    setVersion((version) => version + 1);
  };

  /** Writes the card after a click that asks a subagent to run it. */
  const run = (taskTitle: string, fields: Record<string, unknown>) => {
    write(taskTitle, fields);
    allowRun(wiki, taskTitle);
  };

  const addTask = (event: FormEvent) => {
    event.preventDefault();
    const name = title.trim();
    if (!name) return;
    if (titleTaken(wiki, name)) return setTaken(true);
    run(name, { tags: AGENT_TASK_TAG, "agent-status": "todo", "agent-provider": provider, text: brief.trim() });
    setTitle("");
    setBrief("");
  };

  return (
    <div className="space-y-3">
      <form className="flex flex-wrap items-center gap-2" onSubmit={addTask}>
        <Input
          className="h-8 w-48 text-xs"
          aria-invalid={taken}
          onChange={(e) => {
            setTitle(e.target.value);
            setTaken(false);
          }}
          placeholder="Task title"
          value={title}
        />
        <Input
          className="h-8 min-w-[16rem] flex-1 text-xs"
          onChange={(e) => setBrief(e.target.value)}
          placeholder="What should the agent do?"
          value={brief}
        />
        <Tabs>
          {(["claude", "codex"] as const).map((id) => (
            <TabsTrigger active={provider === id} key={id} onClick={() => setProvider(id)} type="button">
              {id === "codex" ? "Codex" : "Claude"}
            </TabsTrigger>
          ))}
        </Tabs>
        <Button className="px-3 py-1 text-xs" disabled={!title.trim()} type="submit">
          Add task
        </Button>
        {taken && (
          <p className="w-full text-xs text-destructive" role="alert">
            A note with this title already exists
          </p>
        )}
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="h-8 w-48 text-xs"
          onChange={(e) => setLabelFilter(e.target.value)}
          placeholder="Filter by label"
          value={labelFilter}
        />
        <Tabs>
          {[null, ...TASK_PRIORITIES].map((priority) => (
            <TabsTrigger
              active={priorityFilter === priority}
              aria-label={`Filter ${priority ? PRIORITY_NAMES[priority] : "All"}`}
              key={priority ?? "all"}
              onClick={() => setPriorityFilter(priority)}
              type="button"
            >
              {priority ? PRIORITY_NAMES[priority] : "All"}
            </TabsTrigger>
          ))}
        </Tabs>
      </div>
      <Kanban
        anchor="board-columns"
        columns={COLUMNS.map((column) => {
          const cards = tasks.filter((task) => column.statuses.includes(task.status));
          return {
            id: columnId(column.name),
            part: columnId(column.name),
            name: column.name,
            droppable: Boolean(column.dropStatus),
            actions: column.name === "Done" && cards.length > 0 && (
              <Button
                className="px-1.5 py-0 text-[11px]"
                onClick={() => cards.forEach((task) => write(task.title, { [ARCHIVED_FIELD]: "yes" }))}
                type="button"
                variant="ghost"
              >
                Archive done
              </Button>
            ),
            cards: cards.map((task) => ({
              id: task.title,
              name: task.title,
              className: cn(task.status === "failed" && "border-destructive/60"),
              attributes: { "data-tiddly-part": "board:card", "data-tiddly-status": task.status },
              onOpen: () => navigate(task.title),
              content: (
                <TaskCardView
                  blocked={blockedBy(task, allTasks)}
                  queued={mayRun(wiki, task)}
                  replies={readReplies(wiki, task.title)}
                  onOpen={() => navigate(task.title)}
                  onAnswer={onAnswer && (() => onAnswer(task.title) || navigate(task.title))}
                  onArchive={() => write(task.title, { [ARCHIVED_FIELD]: "yes" })}
                  onFields={(fields) => write(task.title, fields)}
                  onMove={(status) => write(task.title, { "agent-status": status })}
                  onRetry={() => run(task.title, { "agent-status": "todo", "agent-result": "" })}
                  onStart={() => run(task.title, {})}
                  task={task}
                />
              ),
            })),
          };
        })}
        onMove={(card, id) => {
          const column = COLUMNS.find((entry) => columnId(entry.name) === id);
          const status = allTasks.find((task) => task.title === card)?.status;
          // Dropped back where it was: a failed card stays failed.
          if (!column?.dropStatus || !status || column.statuses.includes(status)) return;
          write(card, { "agent-status": column.dropStatus });
        }}
        sorted
      />
    </div>
  );
}
