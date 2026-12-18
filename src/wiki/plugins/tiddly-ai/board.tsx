import { useEffect, useState, type DragEvent, type FormEvent, type ReactElement } from "react";

import { Anchor } from "../components/anchor";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { cn } from "../lib/utils";
import { stringifyTwList } from "../shared-tags";
import type { AiProvider } from "./client";
import {
  ARCHIVED_FIELD,
  blockedBy,
  compareTasks,
  readReplies,
  readTasks,
  setTaskFields,
  TASK_PRIORITIES,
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
const CARD_MIME = "text/x-tiddly-task";
const PRIORITY_NAMES: Record<TaskPriority, string> = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" };
const today = () => new Date().toLocaleDateString("en-CA");

interface CardActions {
  onOpen: () => void;
  onRetry: () => void;
  onMove: (status: TaskStatus) => void;
  onArchive: () => void;
  onFields: (fields: Record<string, unknown>) => void;
}

function CardMenu({ task, onMove, onArchive, onFields }: { task: TaskCard } & Pick<CardActions, "onMove" | "onArchive" | "onFields">): ReactElement {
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
        <Button aria-label={`Card actions for ${task.title}`} className="px-1 py-0 text-xs" type="button" variant="ghost">
          ⋯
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
            onFields({ "agent-labels": stringifyTwList(labels.split(",").map((label) => label.trim()).filter(Boolean)) });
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
          <Button className={item} key={column.name} onClick={act(() => onMove(column.dropStatus!))} type="button" variant="ghost">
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
}

function CardThread({ task, replies }: { task: TaskCard; replies: CardReply[] }): ReactElement | null {
  const [open, setOpen] = useState(false);
  if (replies.length === 0) return null;
  return (
    <div>
      <Button aria-expanded={open} className="px-1.5 py-0 text-[11px]" onClick={() => setOpen(!open)} type="button" variant="ghost">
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
  replies,
  onOpen,
  onRetry,
  onMove,
  onArchive,
  onFields,
}: { task: TaskCard; blocked: string[]; replies: CardReply[] } & CardActions): ReactElement {
  const detail = task.result || task.brief;
  const overdue = Boolean(task.due) && task.due < today() && task.status !== "done";
  return (
    <Card
      className={cn("cursor-grab text-[12px]", task.status === "failed" && "border-destructive/60")}
      data-tiddly-part="board:card"
      data-tiddly-status={task.status}
      draggable
      onDragStart={(event: DragEvent) => event.dataTransfer.setData(CARD_MIME, task.title)}
    >
      <CardContent className="space-y-1 p-2.5">
        <div className="flex items-center gap-1.5">
          <button className="min-w-0 flex-1 truncate text-left font-medium hover:underline" onClick={onOpen} type="button">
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
            {task.priority && <Badge className={cn(task.priority === "urgent" && "text-destructive")}>{PRIORITY_NAMES[task.priority]}</Badge>}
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
        {detail && (
          <p className={cn("line-clamp-3 text-muted-foreground", task.status === "failed" && "text-destructive")}>{detail}</p>
        )}
        <CardThread replies={replies} task={task} />
        {task.status === "failed" && (
          <Button className="px-2 py-0.5 text-[11px]" onClick={onRetry} type="button" variant="ghost">
            Retry
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/** tiddly-board: the agents' task cards by status. Adding a card hands it to a subagent. */
export function AgentBoard({ wiki, Tiddler, navigate }: AgentBoardProps): ReactElement {
  const [, setVersion] = useState(0);
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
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

  const addTask = (event: FormEvent) => {
    event.preventDefault();
    const name = title.trim();
    if (!name) return;
    write(name, { tags: AGENT_TASK_TAG, "agent-status": "todo", "agent-provider": provider, text: brief.trim() });
    setTitle("");
    setBrief("");
  };

  return (
    <div className="space-y-3">
      <form className="flex flex-wrap items-center gap-2" onSubmit={addTask}>
        <Input className="h-8 w-48 text-xs" onChange={(e) => setTitle(e.target.value)} placeholder="Task title" value={title} />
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
      <div className="grid auto-cols-[minmax(0,1fr)] grid-flow-col gap-3">
        {COLUMNS.map((column) => {
          const cards = tasks.filter((task) => column.statuses.includes(task.status));
          return (
            <section
              aria-label={column.name}
              className="min-w-0 space-y-2 rounded-md bg-muted/40 p-2"
              data-tiddly-part={`board:column:${column.name.toLowerCase().replace(/\s+/g, "-")}`}
              key={column.name}
              onDragOver={(event) => column.dropStatus && event.preventDefault()}
              onDrop={(event) => {
                const dragged = event.dataTransfer.getData(CARD_MIME);
                if (!column.dropStatus || !dragged) return;
                event.preventDefault();
                write(dragged, { "agent-status": column.dropStatus });
              }}
            >
              <h3 className="flex items-center gap-2 px-1 text-xs font-medium">
                <span className="flex-1">{column.name}</span>
                {column.name === "Done" && cards.length > 0 && (
                  <Button
                    className="px-1.5 py-0 text-[11px]"
                    onClick={() => cards.forEach((task) => write(task.title, { [ARCHIVED_FIELD]: "yes" }))}
                    type="button"
                    variant="ghost"
                  >
                    Archive done
                  </Button>
                )}
                <span className="text-muted-foreground">{cards.length}</span>
              </h3>
              {cards.map((task) => (
                <TaskCardView
                  blocked={blockedBy(task, allTasks)}
                  key={task.title}
                  replies={readReplies(wiki, task.title)}
                  onOpen={() => navigate(task.title)}
                  onArchive={() => write(task.title, { [ARCHIVED_FIELD]: "yes" })}
                  onFields={(fields) => write(task.title, fields)}
                  onMove={(status) => write(task.title, { "agent-status": status })}
                  onRetry={() => write(task.title, { "agent-status": "todo", "agent-result": "" })}
                  task={task}
                />
              ))}
            </section>
          );
        })}
        <Anchor name="board-columns" />
      </div>
    </div>
  );
}
