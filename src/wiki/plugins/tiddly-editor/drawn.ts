// Shows on the drawn page what only the rich editor shows: a task as a box, and a code block's language.

/** A list item and the text whose marker a box stands for. */
const shown = new WeakMap<Element, { box: Element; text: Text }>();

/** The text that starts a list item, after its box. A spaced Markdown list holds it in a paragraph. */
function firstText(item: Element): Text | undefined {
  let node: ChildNode | null = item.firstChild;
  while (
    node &&
    ((node as Element).hasAttribute?.("data-task-box") || (node.nodeType === 3 && !node.textContent!.trim()))
  )
    node = node.nextSibling;
  if ((node as Element | null)?.tagName === "P") node = node!.firstChild;
  return node?.nodeType === 3 ? (node as Text) : undefined;
}

/** The marker at the start of an item that the editor shows as a task: each parser has its own. */
function markerOf(item: Element, text: string): RegExpExecArray | null {
  // A table cell holds HTML, which the editor reads as TiddlyWiki's Markdown does a capital X: not as a task.
  if (item.closest("td, th")) return /^\[([ x])\] /.exec(text);
  return (item.closest(".markdown") ? /^\[([ xX])\] / : /^\[([ x])\](?: |$)/).exec(text);
}

function showList(list: Element): void {
  const items = [...list.children].filter((child) => child.tagName === "LI");
  const tasks = items.map((item) => {
    const text = firstText(item);
    const held = shown.get(item);
    const same = held && held.text === text;
    return { item, text, held, same, marker: same || !text ? null : markerOf(item, text.data) };
  });
  // A list in a cell is tasks only when every item is one.
  const some = list.closest("td, th") && tasks.some(({ same, marker }) => !same && !marker);
  for (const { item, text, held, same, marker } of tasks) {
    if (same && !some) continue;
    if (some || !marker) {
      held?.box.remove();
      item.removeAttribute("data-task");
      shown.delete(item);
      continue;
    }
    const document = item.ownerDocument;
    const box = document.createElement("span");
    box.setAttribute("data-task-box", "");
    box.setAttribute("role", "checkbox");
    box.setAttribute("aria-checked", String(marker[1] !== " "));
    box.setAttribute("aria-disabled", "true");
    box.setAttribute("aria-label", "Task");
    // Inert, not disabled: a disabled box does not look as the editor's does.
    const input = box.appendChild(document.createElement("input"));
    input.type = "checkbox";
    input.checked = marker[1] !== " ";
    input.setAttribute("inert", "");
    text!.data = text!.data.slice(marker[0].length);
    held?.box.remove();
    item.prepend(box);
    item.setAttribute("data-task", "");
    shown.set(item, { box, text: text! });
  }
}

/** Shows `root` as the editor would, now and after each later change. Returns what stops it. */
export function drawLikeEditor(root: HTMLElement): () => void {
  const draw = () => {
    for (const list of root.querySelectorAll("ul")) showList(list);
    for (const code of root.querySelectorAll<HTMLElement>('pre > code[class*="language-"]')) {
      const language = /language-(\S+)/.exec(code.className)?.[1];
      if (language) code.parentElement!.dataset.language = language;
    }
    observer.takeRecords(); // Not for these changes.
  };
  const observer = new MutationObserver(draw);
  observer.observe(root, { childList: true, characterData: true, subtree: true });
  draw();
  return () => observer.disconnect();
}

type CodeBlock = { language?: string; domNodes: Node[]; document: { isTiddlyWikiFakeDom?: boolean } };

// TiddlyWiki does not put a fence's language on the page, so its code block widget does here.
export function markCodeLanguages(proto: { postRender?: () => void }): void {
  const previous = proto.postRender;
  proto.postRender = function (this: CodeBlock) {
    previous?.call(this);
    const pre = this.domNodes[0] as HTMLElement | undefined;
    // Not in exported HTML.
    if (this.language && pre && !this.document.isTiddlyWikiFakeDom) pre.setAttribute("data-language", this.language);
  };
}
