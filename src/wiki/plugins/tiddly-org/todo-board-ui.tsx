import { type ReactElement, useState } from "react";

import { ColumnBoard, dragCardProps } from "../components/column-board";
import { Badge } from "../components/ui/badge";
import { Card, CardContent } from "../components/ui/card";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { cn } from "../lib/utils";
import { AgendaPage, howToAdd, useAgendaView, useWikiVersion } from "./agenda-ui";
import { effectiveTodo, type Fields } from "./org-core";
import { ProgressPills, taskTitle, useHeadingName } from "./heading-name";
import { useOrgHeadings } from "./org-headings";
import { useOrgViewMode } from "./org-views";
import { showTaskNotice } from "./task-notice";
import { buildTodoBoard, type TodoCard, TODO_ITEMS_FILTER } from "./todo-board";
import { nextTodoPatch, readTodoSequence, TODO_KEYWORDS_CONFIG, toFloating } from "./todo-actions";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Fields } | undefined;
    getTiddlerText(title: string): string | undefined;
    addTiddler(tiddler: unknown): void;
  };
  rootWidget: { dispatchEvent: (e: Record<string, unknown>) => void };
};

const CARD_MIME = "text/x-tiddly-org-task";

interface TaskCardProps {
  card: TodoCard;
  done: boolean;
  dragKey: string;
  navigate: (title: string) => void;
}

export function TaskCard({ card, done, dragKey, navigate }: TaskCardProps): ReactElement {
  const { title, priority, heading } = card;
  const { name = title, progress } = useHeadingName(heading);
  return (
    <Card
      className={cn("cursor-grab text-[12px]", done && "opacity-70")}
      data-todo-card={title}
      {...dragCardProps(CARD_MIME, dragKey)}
    >
      <CardContent className="flex flex-wrap items-start gap-1.5 p-2.5">
        {priority && <Badge>#{priority}</Badge>}
        <ProgressPills progress={progress} />
        <button
          type="button"
          className="group min-w-0 flex-1 basis-20 text-left break-words pointer-coarse:min-h-[44px]"
          onClick={() => navigate(title)}
          title={taskTitle(title, heading)}
        >
          <span className={cn("block font-medium group-hover:underline", done && "line-through")}>{name}</span>
          {heading && <span className="block text-muted-foreground">{title}</span>}
        </button>
      </CardContent>
    </Card>
  );
}

/** Kanban of tiddlers with a `todo` field and of `.org` headings; dropping a card sets its state like the chip does. */
export function TodoBoard({ navigate }: { navigate: (title: string) => void }): ReactElement {
  useWikiVersion();
  const seq = readTodoSequence($tw.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG));
  const items = $tw.wiki.filterTiddlers(TODO_ITEMS_FILTER).flatMap((title) => {
    const tiddler = $tw.wiki.getTiddler(title);
    return tiddler ? [{ title, fields: tiddler.fields }] : [];
  });
  const { headings, loaded, error, cycle } = useOrgHeadings();
  // A note title has no line break, so a heading's drag key cannot be taken for one.
  const headingKey = (file: string, start: number) => `${start}\n${file}`;
  const [refused, setRefused] = useState("");
  const setState = (keyword: string, title: string) => {
    setRefused("");
    const heading = headings.find((h) => headingKey(h.file, h.start) === title);
    if (heading) {
      if (heading.todo !== keyword) void cycle(heading, keyword);
      return;
    }
    const tiddler = $tw.wiki.getTiddler(title);
    if (!tiddler) return;
    // A column can come from a file's own `#+TODO:` line alone; a note cannot take that state.
    if (![...seq.active, ...seq.done].includes(keyword) && !items.some((i) => effectiveTodo(i.fields) === keyword))
      return setRefused(`The wiki has no ${keyword} state.`);
    $tw.wiki.addTiddler(new $tw.Tiddler(tiddler, nextTodoPatch(tiddler.fields, seq, toFloating(new Date()), keyword)));
    showTaskNotice(title, tiddler.fields);
    $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  };
  const columns = buildTodoBoard(items, seq, headings);
  return (
    <div data-tiddly-part="org-board" className="flex flex-col gap-2">
      {(refused || error) && (
        <p role="alert" className="text-sm text-destructive">
          {refused || error}
        </p>
      )}
      {loaded && columns.every((column) => column.cards.length === 0) && (
        <p className="text-sm text-muted-foreground">{howToAdd("Set task state…")}</p>
      )}
      <ColumnBoard
        mime={CARD_MIME}
        onDrop={setState}
        columns={columns.map((column) => ({
          id: column.keyword,
          name: column.keyword,
          droppable: true,
          count: column.cards.length,
          cards: column.cards.map((card) => {
            const { heading } = card;
            const key = heading ? headingKey(card.title, heading.start) : card.title;
            const done = heading ? heading.done : column.done;
            return <TaskCard card={card} done={done} dragKey={key} key={key} navigate={navigate} />;
          }),
        }))}
      />
    </div>
  );
}

/** The Calendar page's Agenda tab: the dated agenda or the TODO board. */
export function AgendaTab({ navigate }: { navigate: (title: string) => void }): ReactElement {
  const [mode, setMode, ref] = useOrgViewMode();
  const view = useAgendaView();
  return (
    <div ref={ref} className="flex flex-col gap-3">
      <Tabs className="gap-1 self-start border-b border-border">
        <TabsTrigger active={mode === "agenda"} onClick={() => setMode("agenda")}>
          Agenda
        </TabsTrigger>
        <TabsTrigger active={mode === "board"} onClick={() => setMode("board")}>
          Board
        </TabsTrigger>
      </Tabs>
      {mode === "board" ? <TodoBoard navigate={navigate} /> : <AgendaPage navigate={navigate} view={view} />}
    </div>
  );
}
