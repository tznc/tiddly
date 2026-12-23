import Link from "@docusaurus/Link";
import clsx from "clsx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { activeChapter } from "../../lib/tour";
import Section from "../Section";
import styles from "./styles.module.css";

const FileFigure = () => (
  <figure className={styles.fig} role="img" aria-label="An Obsidian vault and the Markdown source of Reading list">
    <div className={styles.bar}>
      <span className={styles.dot} />
      Field notes
    </div>
    <div className={styles.file}>
      <pre className={styles.tree}>
        <code>
          {
            "Field notes/\n├── .obsidian/\n├── attachments/\n├── Anarres glossary.md\n├── Journal 11 December.md\n├── Le Guin.md\n└── "
          }
          <b>Reading list.md</b>
        </code>
      </pre>
      <pre className={styles.src}>
        <code>
          <i>---</i>
          {"\n"}
          <i>tags:</i>
          {" [books, inbox]\n"}
          <i>---</i>
          {
            "\n\nStarted *The Dispossessed*.\nNotes go in [[Le Guin]] and\nthe [[Anarres glossary]].\n\n## Next up\n- [x] The Left Hand of Darkness\n- [ ] Piranesi, from [[Ana]]\n- [ ] A Psalm for the Wild-Built"
          }
        </code>
      </pre>
    </div>
  </figure>
);

const HITS = [
  { title: "Anarres glossary", text: <>Pravic words, in the order they come up.</> },
  {
    title: "Le Guin",
    text: (
      <>
        Reading notes, see the <strong>glossary</strong> for names and places.
      </>
    ),
  },
  {
    title: "Reading list",
    text: (
      <>
        Notes go in Le Guin and the Anarres <strong>glossary</strong>.
      </>
    ),
  },
  {
    title: "Journal 3 December",
    text: (
      <>
        Started a <strong>glossary</strong> page for the new book.
      </>
    ),
  },
];

const PaletteFigure = () => (
  <figure
    className={clsx(styles.fig, styles.palFig)}
    role="img"
    aria-label="The command palette searching for glossary, with ranked notes"
  >
    <div className={styles.pal}>
      <div className={styles.palInput}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="7" cy="7" r="4.5" />
          <path d="m10.5 10.5 3 3" />
        </svg>
        <span>glossary</span>
        <kbd>esc</kbd>
      </div>
      <ul className={styles.palList}>
        {HITS.map(({ title, text }, i) => (
          <li key={title} className={clsx(i === 0 && styles.isOn)}>
            <b>{title}</b>
            <span>{text}</span>
          </li>
        ))}
      </ul>
      <div className={styles.palFoot}>
        <span>
          <kbd>↵</kbd> Open
        </span>
        <span>
          <kbd>⌘N</kbd> New note
        </span>
        <span>
          <kbd>↑↓</kbd> Move
        </span>
      </div>
    </div>
  </figure>
);

const DIFF = [
  { mark: " ", line: "!! Next up" },
  { mark: "−", line: "* [ ] The Left Hand of Darkness", kind: styles.del },
  { mark: "+", line: "* [x] The Left Hand of Darkness", kind: styles.add },
  { mark: "+", line: "* [ ] Piranesi, borrowed from [[Ana]]", kind: styles.add },
  { mark: " ", line: "* [ ] A Psalm for the Wild-Built" },
];

const DiffFigure = () => (
  <figure
    className={styles.fig}
    role="img"
    aria-label="A diff of the note Reading list between 8 and 11 December, with a restore action"
  >
    <div className={styles.bar}>
      <span className={styles.dot} />
      Reading list<span className={styles.meta}>8 Dec 18:12 → 11 Dec 09:41</span>
    </div>
    <div className={styles.diff}>
      {DIFF.map(({ mark, line, kind }, i) => (
        <div key={i} className={clsx(styles.row, kind)}>
          <i>{mark}</i>
          <code>{line}</code>
        </div>
      ))}
    </div>
    <div className={styles.diffFoot}>
      <span>3 versions kept</span>
      <span className={styles.mockBtn}>Restore 8 Dec</span>
    </div>
  </figure>
);

const CHAPTERS = [
  {
    title: "Works with Markdown and Obsidian",
    text: "Tiddly is fully Markdown compatible. On a computer, open an Obsidian vault and Tiddly edits its notes in place, with tags, links and attachments.",
    figure: <FileFigure />,
  },
  {
    title: "Finds any note from one search box",
    text: "Press ⌘K, or Ctrl+K on Windows and Linux. The palette searches titles and text, ranks the hits and shows a snippet of each.",
    figure: <PaletteFigure />,
  },
  {
    title: "Compares and restores versions",
    text: "Compare a saved version with the one before it. Restoring a version makes it the newest save.",
    figure: <DiffFigure />,
  },
];

// On wide screens with motion allowed, the chapters pin and swap as the reader scrolls.
// Elsewhere every chapter shows at once.
const PINNED = "(min-width: 1024px) and (prefers-reduced-motion: no-preference)";

export default function Tour(): ReactNode {
  const [pinned, setPinned] = useState(false);
  const [active, setActive] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  const pin = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const query = matchMedia(PINNED);
    let frame = 0;
    const step = () => {
      frame = 0;
      if (!query.matches || !track.current || !pin.current) return;
      const { top, height } = track.current.getBoundingClientRect();
      const stick = parseFloat(getComputedStyle(pin.current).top) || 0;
      setActive(
        activeChapter({ top, stick, trackHeight: height, pinHeight: pin.current.offsetHeight, count: CHAPTERS.length }),
      );
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(step);
    };
    const onMode = () => {
      setPinned(query.matches);
      onScroll();
    };
    onMode();
    query.addEventListener("change", onMode);
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      query.removeEventListener("change", onMode);
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onScroll);
    };
  }, []);

  return (
    <Section id="tour" className={clsx(styles.tour, pinned && styles.isPinned)}>
      <h2>How Tiddly keeps your notes</h2>
      <div ref={track} className={styles.track}>
        <div ref={pin} className={styles.pin}>
          {CHAPTERS.map(({ title, text, figure }, i) => (
            <div key={title} className={clsx(styles.chap, (!pinned || i === active) && styles.isOn)}>
              <div className={styles.text}>
                <h3>{title}</h3>
                <p>
                  {text} {i === 0 && <Link to="/docs/guides/markdown-folders/">Check your vault</Link>}
                  {i === 2 && <Link to="/docs/guides/restore-tiddlers/">Restore a version</Link>}
                </p>
              </div>
              {figure}
            </div>
          ))}
        </div>
      </div>
    </Section>
  );
}
