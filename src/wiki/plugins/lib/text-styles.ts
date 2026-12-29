// Tailwind's reset makes headings, lists, quotes and code look like plain text; these give each its look back.
export const TEXT_STYLES = [
  "[&_.ProseMirror>:first-child]:mt-0 [&_h1]:mt-5 [&_h1]:mb-1.5 [&_h2]:mt-4 [&_h2]:mb-1 [&_h3]:mt-3 [&_h3]:mb-1",
  "[&_h1]:text-[1.75em] [&_h2]:text-[1.4em] [&_h3]:text-[1.15em] [&_:is(h1,h2,h3)]:font-bold [&_:is(h1,h2,h3)]:leading-[1.3] [&_:is(h4,h5,h6)]:font-semibold",
  "[&_:is(ul,ol)]:my-1 [&_li_:is(ul,ol)]:my-0 [&_:is(ul,ol)]:pl-6 [&_ul]:list-disc [&_ul_ul]:list-[circle] [&_ol]:list-decimal [&_li]:marker:text-muted-foreground",
  "[&_ul[data-type=taskList]]:list-none [&_ul[data-type=taskList]]:pl-0 [&_ul[data-type=taskList]>li]:flex [&_ul[data-type=taskList]>li]:gap-2 [&_ul[data-type=taskList]>li>div]:min-w-0 [&_ul[data-type=taskList]>li>div]:flex-1",
  // On touch the label is 44px wide and as tall as its row: a taller one would take the taps of the next row.
  "[&_ul[data-type=taskList]_input]:accent-primary pointer-coarse:[&_ul[data-type=taskList]_input]:size-[20px] pointer-coarse:[&_ul[data-type=taskList]_input]:mt-px pointer-coarse:[&_ul[data-type=taskList]>li>label]:flex pointer-coarse:[&_ul[data-type=taskList]>li>label]:w-[44px] pointer-coarse:[&_ul[data-type=taskList]>li>label]:shrink-0 pointer-coarse:[&_ul[data-type=taskList]>li>label]:justify-center pointer-coarse:[&_ul[data-type=taskList]>li>label]:items-start pointer-coarse:[&_ul[data-type=taskList]>li>label]:-mx-[12px]",
  "[&_:is(blockquote,.tiddly-quoteblock)]:my-2 [&_:is(blockquote,.tiddly-quoteblock)]:border-l-2 [&_:is(blockquote,.tiddly-quoteblock)]:border-primary [&_:is(blockquote,.tiddly-quoteblock)]:pl-3 [&_:is(blockquote,.tiddly-quoteblock)]:text-muted-foreground",
  "[&_:not(pre)>code]:rounded-[4px] [&_:not(pre)>code]:bg-foreground/8 [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5 [&_mark]:rounded-[3px] [&_mark]:bg-[color-mix(in_srgb,var(--color-brand)_60%,transparent)] [&_mark]:px-0! [&_mark]:text-inherit [&_hr]:my-4",
  "[&_p]:my-1.5 [&_li_p]:my-0 [&_:is(td,th)_p]:my-0 [&_table]:my-2 [&_dt]:mt-2 [&_dt:first-child]:mt-0 [&_dt]:font-semibold [&_dd]:pl-6",
  // TiddlyWiki sets `align` on a centred or right heading cell, which must keep it.
  "[&_th:not([align])]:text-left",
].join(" ");

/** How the rich editor shows a note's tables, pictures and links, on top of `TEXT_STYLES`. */
export const NOTE_STYLES = [
  TEXT_STYLES,
  "[&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1",
  "[&_th]:border [&_th]:border-border [&_th]:bg-foreground/3 [&_th]:px-2 [&_th]:py-1",
  "[&_img]:max-w-full [&_img]:rounded-[6px] [&_a]:text-primary [&_a]:underline",
  // The Markdown plugin gives the dividers it draws their own colour and space.
  "[&_.markdown_hr]:my-4! [&_.markdown_hr]:border-border!",
  // Drawn by TiddlyWiki: a task, and a code block that names its language. `drawn.ts` marks both.
  "[&_li[data-task]]:relative [&_li[data-task]]:-ml-6 [&_li[data-task]]:list-none [&_li[data-task]]:pl-[calc(13px+--spacing(2))] [&_[data-task-box]]:absolute [&_[data-task-box]]:left-0 [&_[data-task-box]]:top-[3px] [&_[data-task-box]]:flex [&_[data-task-box]>input]:m-0 [&_[data-task-box]>input]:accent-primary",
  "pointer-coarse:[&_li[data-task]]:pl-[calc(20px+--spacing(2))] pointer-coarse:[&_[data-task-box]]:top-px pointer-coarse:[&_[data-task-box]>input]:size-[20px]",
  "[&_pre[data-language]]:my-2! [&_pre[data-language]]:overflow-x-auto [&_pre[data-language]]:rounded-[8px]! [&_pre[data-language]]:border! [&_pre[data-language]]:border-border! [&_pre[data-language]]:bg-foreground/2! [&_pre[data-language]]:px-3! [&_pre[data-language]]:py-2!",
  "[&_pre[data-language]]:before:content-[attr(data-language)] [&_pre[data-language]]:before:block [&_pre[data-language]]:before:-mx-3 [&_pre[data-language]]:before:-mt-2 [&_pre[data-language]]:before:mb-2 [&_pre[data-language]]:before:border-b [&_pre[data-language]]:before:border-border [&_pre[data-language]]:before:px-2 [&_pre[data-language]]:before:py-1 [&_pre[data-language]]:before:font-mono [&_pre[data-language]]:before:text-xs [&_pre[data-language]]:before:text-foreground",
].join(" ");

/**
 * For note text that TiddlyWiki draws, so that it looks as in the rich editor. What the editor draws with its
 * own elements, such as a code block, is styled here on TiddlyWiki's.
 */
export const DRAWN_STYLES = [
  NOTE_STYLES,
  "text-base leading-[1.65] text-foreground [&>:first-child]:mt-0! [&>:first-child>:first-child]:mt-0! [&_li]:mt-0! [&_hr]:my-4! [&_hr]:border-border!",
  "[&_pre]:my-2! [&_pre]:overflow-x-auto [&_pre]:rounded-[8px]! [&_pre]:border! [&_pre]:border-border! [&_pre]:bg-foreground/2! [&_pre]:px-3! [&_pre]:py-2! [&_pre]:font-mono [&_pre]:text-sm!",
  "[&_pre_code]:text-[length:inherit]! [&_pre_code]:leading-[inherit]!",
  "[&_a.tc-tiddlylink-missing]:italic [&_a.tc-tiddlylink-missing]:decoration-dashed [&_span[class=tc-inline-style]:not([style])]:bg-[color-mix(in_srgb,var(--color-brand)_60%,transparent)]",
].join(" ");
