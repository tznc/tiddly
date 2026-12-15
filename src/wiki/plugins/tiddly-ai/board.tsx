import { useEffect, useState, type FormEvent, type ReactElement } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { cn } from "../lib/utils";
import type { AiProvider } from "./client";
import { readTasks, setTaskFields, type BoardWiki, type TaskCard, type TaskStatus } from "./coordinator";
import { AGENT_TASK_TAG, type TiddlerConstructor } from "./orchestrator";

export const BOARD_VIEW_TITLE = "$:/plugins/tiddly-ai/ui/BoardView";

const COLUMNS: { name: string; statuses: TaskStatus[] }[] = [
  { name: "Todo", statuses: ["todo"] },
  { name: "Running", statuses: ["running"] },
  { name: "Needs input", statuses: ["needs-input"] },
  { name: "Done", statuses: ["done", "failed"] },
];

interface AgentBoardProps {
  wiki: BoardWiki;
  Tiddler: TiddlerConstructor;
  navigate: (title: string) => void;
}

function TaskCardView({ task, onOpen, onRetry }: { task: TaskCard; onOpen: () => void; onRetry: () => void }): ReactElement {
  const detail = task.result || task.brief;
  return (
    <Card className={cn("text-[12px]", task.status === "failed" && "border-destructive/60")}>
      <CardContent className="space-y-1 p-2.5">
        <div className="flex items-center gap-1.5">
          <button className="min-w-0 flex-1 truncate text-left font-medium hover:underline" onClick={onOpen} type="button">
            {task.title}
          </button>
          <Badge>{task.provider === "codex" ? "Codex" : "Claude"}</Badge>
        </div>
        {detail && (
          <p className={cn("line-clamp-3 text-muted-foreground", task.status === "failed" && "text-destructive")}>{detail}</p>
        )}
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
  // Cards change outside React (the coordinator, agents editing .tid files), so re-read on every wiki change.
  useEffect(() => {
    const onChange = () => setVersion((version) => version + 1);
    wiki.addEventListener?.("change", onChange);
    return () => wiki.removeEventListener?.("change", onChange);
  }, [wiki]);
  const tasks = readTasks(wiki);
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
      <div className="grid grid-cols-4 gap-3">
        {COLUMNS.map((column) => {
          const cards = tasks.filter((task) => column.statuses.includes(task.status));
          return (
            <section aria-label={column.name} className="min-w-0 space-y-2 rounded-md bg-muted/40 p-2" key={column.name}>
              <h3 className="flex items-center justify-between px-1 text-xs font-medium">
                {column.name} <span className="text-muted-foreground">{cards.length}</span>
              </h3>
              {cards.map((task) => (
                <TaskCardView
                  key={task.title}
                  onOpen={() => navigate(task.title)}
                  onRetry={() => write(task.title, { "agent-status": "todo", "agent-result": "" })}
                  task={task}
                />
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
