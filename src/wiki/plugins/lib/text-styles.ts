// Tailwind's reset makes headings, lists, quotes and code look like plain text; these give each its look back.
export const TEXT_STYLES = [
  "[&_.ProseMirror>:first-child]:mt-0 [&_h1]:mt-5 [&_h1]:mb-1.5 [&_h2]:mt-4 [&_h2]:mb-1 [&_h3]:mt-3 [&_h3]:mb-1",
  "[&_h1]:text-[1.75em] [&_h2]:text-[1.4em] [&_h3]:text-[1.15em] [&_:is(h1,h2,h3)]:font-bold [&_:is(h1,h2,h3)]:leading-[1.3] [&_:is(h4,h5,h6)]:font-semibold",
  "[&_:is(ul,ol)]:my-1 [&_li_:is(ul,ol)]:my-0 [&_:is(ul,ol)]:pl-6 [&_ul]:list-disc [&_ul_ul]:list-[circle] [&_ol]:list-decimal [&_li]:marker:text-muted-foreground",
  "[&_ul[data-type=taskList]]:list-none [&_ul[data-type=taskList]]:pl-0 [&_ul[data-type=taskList]>li]:flex [&_ul[data-type=taskList]>li]:gap-2 [&_ul[data-type=taskList]>li>div]:min-w-0 [&_ul[data-type=taskList]>li>div]:flex-1",
  "[&_:is(blockquote,.tiddly-quoteblock)]:my-2 [&_:is(blockquote,.tiddly-quoteblock)]:border-l-2 [&_:is(blockquote,.tiddly-quoteblock)]:border-primary [&_:is(blockquote,.tiddly-quoteblock)]:pl-3 [&_:is(blockquote,.tiddly-quoteblock)]:text-muted-foreground",
  "[&_:not(pre)>code]:rounded-[4px] [&_:not(pre)>code]:bg-foreground/8 [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5 [&_mark]:rounded-[3px] [&_mark]:bg-accent [&_mark]:px-0! [&_mark]:text-inherit [&_hr]:my-4",
].join(" ");
