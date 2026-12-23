import Link from "@docusaurus/Link";
import { useEffect, useRef, type ReactNode } from "react";
import type { DemoVideo } from "../../lib/demo-video";
import Section from "../Section";
import styles from "./styles.module.css";
import { DISCORD_INVITE_URL } from "@site/src/discord";

const FLOW_LABEL =
  "A workflow: on save of notes tagged meeting, the workflow Meeting follow-up adds a tag, appends to the Inbox and sets a field";

type Node = { x: number; y: number; w: number; h: number; k: string; t: string; m?: string; main?: boolean };

// Each pulse starts part way along its line, so they do not move in step.
const DELAYS = [0.4, 1, 1.5, 2];

// One diagram per shape: wide lanes on desktop, a tall tree on a phone.
const FLOWS: { id: string; className?: string; box: string; lines: string[]; nodes: Node[] }[] = [
  {
    id: "wl",
    className: styles.wide,
    box: "0 0 1200 400",
    lines: ["M300 200 H470", "M730 200 C810 200 820 80 900 80", "M730 200 H900", "M730 200 C810 200 820 320 900 320"],
    nodes: [
      { x: 40, y: 150, w: 260, h: 100, k: "Trigger", t: "On save", m: "[tag[meeting]]" },
      {
        x: 470,
        y: 136,
        w: 260,
        h: 128,
        k: "Workflow tiddler",
        t: "Meeting follow-up",
        m: "Last run 11 Dec, 09:41",
        main: true,
      },
      { x: 900, y: 40, w: 260, h: 80, k: "Action", t: "Add tag: follow-up" },
      { x: 900, y: 160, w: 260, h: 80, k: "Action", t: "Append to Inbox" },
      { x: 900, y: 280, w: 260, h: 80, k: "Action", t: "Set field: status" },
    ],
  },
  {
    id: "wt",
    className: styles.tall,
    box: "0 0 340 520",
    lines: ["M170 92 V150", "M170 254 C170 300 60 300 60 350", "M170 254 V350", "M170 254 C170 300 280 300 280 350"],
    nodes: [
      { x: 40, y: 8, w: 260, h: 84, k: "Trigger · on save", t: "[tag[meeting]]" },
      {
        x: 40,
        y: 150,
        w: 260,
        h: 104,
        k: "Workflow tiddler",
        t: "Meeting follow-up",
        m: "Last run 11 Dec, 09:41",
        main: true,
      },
      { x: 4, y: 350, w: 104, h: 160, k: "Action", t: "Add tag", m: "follow-up" },
      { x: 118, y: 350, w: 104, h: 160, k: "Action", t: "Append", m: "to Inbox" },
      { x: 232, y: 350, w: 104, h: 160, k: "Action", t: "Set field", m: "status" },
    ],
  },
];

// The recorded demo (web/demo), shown only when Deploy Web rendered it.
export function Demo({ video }: { video: DemoVideo }): ReactNode {
  return (
    <Section id="demo" className={styles.demo}>
      <h2>See Tiddly at work</h2>
      <video
        className={styles.demoVideo}
        src={video.src}
        poster={video.poster ?? undefined}
        aria-label="Demo of Tiddly: writing a note, asking an agent, a task on the board and the command palette"
        controls
        muted
        playsInline
        preload="metadata"
      />
    </Section>
  );
}

export function Workflows(): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  // The pulses hold still, part way along their lines, until the diagram is on screen. Then they
  // run twice, for under five seconds, and rest at the ends. Under reduced motion they never run.
  useEffect(() => {
    if (!box.current) return;
    const svgs = box.current.querySelectorAll("svg");
    svgs.forEach((svg) => {
      svg.setCurrentTime(0);
      svg.pauseAnimations();
    });
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        svgs.forEach((svg) => svg.unpauseAnimations());
        seen.disconnect();
      },
      { threshold: 0.5 },
    );
    seen.observe(box.current);
    return () => seen.disconnect();
  }, []);

  return (
    <Section id="workflows" surface>
      <div className={styles.headRow}>
        <h2>Workflows saved as notes</h2>
        <p>
          A workflow is a tiddler with a trigger and a list of actions. Tiddly runs it on save, on a timer, at a set
          time each day, or when you press Run.
        </p>
      </div>
      <div ref={box} className={styles.diagram}>
        {FLOWS.map(({ id, className, box: viewBox, lines, nodes }) => (
          <svg key={id} className={className} viewBox={viewBox} role="img" aria-label={FLOW_LABEL}>
            <g className={styles.lines}>
              {lines.map((d, i) => (
                <path key={d} id={`${id}${i}`} d={d} />
              ))}
            </g>
            {nodes.map(({ x, y, w, h, k, t, m, main }) => {
              const tx = x + (w < 200 ? 14 : 22);
              return (
                <g key={t} className={main ? `${styles.node} ${styles.main}` : styles.node}>
                  <rect x={x} y={y} width={w} height={h} rx={14} />
                  <text x={tx} y={y + 34} className={styles.k}>
                    {k}
                  </text>
                  <text x={tx} y={y + 64} className={styles.t}>
                    {t}
                  </text>
                  {m ? (
                    <text x={tx} y={y + 88} className={styles.m}>
                      {m}
                    </text>
                  ) : null}
                </g>
              );
            })}
            <g className={styles.pulses}>
              {lines.map((d, i) => (
                <circle key={d} r={5}>
                  <animateMotion dur="2.4s" repeatCount="2" fill="freeze" begin={`${-(DELAYS[i] ?? 0)}s`}>
                    <mpath href={`#${id}${i}`} />
                  </animateMotion>
                </circle>
              ))}
            </g>
          </svg>
        ))}
      </div>
    </Section>
  );
}

const ICON = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

function Icon({ d, label }: { d: string; label?: string }): ReactNode {
  return (
    <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden={label ? undefined : true} {...ICON}>
      <path d={d} />
    </svg>
  );
}

const GEAR =
  "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z";
const MINUS = "M5 12h14";
const CLOSE = "M18 6 6 18 M6 6l12 12";
const SEND = "M3 3l3 9-3 9 19-9Z M6 12h16";

export function Agents(): ReactNode {
  return (
    <Section id="agents" className={styles.agents} surface>
      <div className={styles.split}>
        <div className={styles.splitText}>
          <h2>Agents in a dock, beside your notes</h2>
          <p>
            On desktop, the agent dock sits at the bottom of the window. The orchestrator is always open there: ask it
            for something and it answers, or it opens a new chat for the work and starts it. Each chat edits the same
            notes you do.
          </p>
          <ul className={styles.clis} aria-label="Agent command-line tools Tiddly can run">
            <li>
              <code>claude</code>
              <span>Claude Code</span>
            </li>
            <li>
              <code>codex</code>
              <span>Codex</span>
            </li>
          </ul>
          <p className={styles.note}>
            Agents run with your own Claude Code or Codex login. Tiddly finds them on your PATH.
          </p>
        </div>
        <figure
          className={styles.dockScene}
          role="img"
          aria-label="The agent dock: the orchestrator opened a Week 50 summary chat, which is writing the note in its own window"
        >
          <div className={styles.window}>
            <div className={styles.winHead}>
              <span className={styles.winTitle}>Week 50 summary</span>
              <span className={styles.spin} />
              <Icon d={MINUS} />
              <Icon d={CLOSE} />
            </div>
            <div className={styles.msgs}>
              <p className={styles.you}>Summarise this week's journal into a note called Week 50.</p>
              <div className={styles.bot}>
                {["Read Journal 11 December", "Read Journal 10 December", "Write Week 50"].map((line) => (
                  <span key={line} className={styles.tool}>
                    {line}
                  </span>
                ))}
                <p>Week 50 links the three journal entries and lists the two open follow-ups from Monday.</p>
              </div>
            </div>
            <div className={styles.composer}>
              <span>Ask the agent…</span>
              <span className={styles.send}>
                <Icon d={SEND} />
              </span>
            </div>
          </div>
          <div className={styles.dock}>
            <div className={styles.dockHead}>
              <span>Agents</span>
              <span className={styles.badge}>
                <span className={styles.spin} />1
              </span>
              <Icon d={GEAR} />
              <Icon d={MINUS} />
            </div>
            <ul className={styles.chats}>
              <li className={styles.openChat}>
                Week 50 summary <span className={styles.spin} />
              </li>
              <li>Reading list</li>
            </ul>
            <div className={styles.orch}>
              <span className={styles.orchTitle}>Orchestrator</span>
              <div className={styles.msgs}>
                <p className={styles.you}>Write up this week in its own chat.</p>
                <div className={styles.bot}>
                  <span className={styles.tool}>Opened chat Week 50 summary</span>
                  <p>Started a chat for it. It's reading your journal now.</p>
                </div>
              </div>
              <div className={styles.composer}>
                <span>Ask the agent…</span>
                <span className={styles.send}>
                  <Icon d={SEND} />
                </span>
              </div>
            </div>
          </div>
        </figure>
      </div>
    </Section>
  );
}

const QUESTIONS: [string, string, string?, string?][] = [
  [
    "Which devices does Tiddly run on?",
    "macOS, Windows and Linux on desktop, and iOS and Android on phones and tablets. The wiki format is the same on all of them.",
  ],
  [
    "Is my wiki still a normal TiddlyWiki?",
    "You can open a TiddlyWiki folder on desktop. Check server plugins and custom templates before switching.",
    "/docs/reference/compatibility/",
    "Check TiddlyWiki compatibility",
  ],
  [
    "Does Tiddly work with Markdown and Obsidian?",
    "Yes. Tiddly is fully Markdown compatible. On a computer, open an Obsidian vault and Tiddly reads and writes its notes in place, with frontmatter, tags, links and attachments.",
  ],
  ["Do I need an account?", "You can use a local wiki without an account. Notes are files on your device."],
  [
    "Does Tiddly sync between devices?",
    "Check File → Sync on desktop for availability in your build. For a local wiki, you can also use a folder sync tool. Avoid simultaneous edits.",
    "/docs/service/sync/",
    "Set up device sync",
  ],
  [
    "Can I import tiddlers from another wiki?",
    "On desktop, drop tiddlers exported from another TiddlyWiki on the window. Tiddly lists them and imports them after you confirm.",
    "/docs/guides/import-tiddlers/",
    "Import selected tiddlers",
  ],
];

export function Questions(): ReactNode {
  return (
    <Section id="faq" className={styles.faq}>
      <div className={styles.split}>
        <div className={styles.splitText}>
          <h2>Questions about Tiddly</h2>
          <p>
            Explore the <Link to="/docs/service/">hosted service</Link>,{" "}
            <Link to="/docs/guides/open-tiddlywiki-folder/">open an existing folder</Link> or browse the{" "}
            <Link to="/docs/reference/plugins/">plugin API reference</Link>.
          </p>
        </div>
        <dl className={styles.faqList}>
          {QUESTIONS.map(([q, a, href, label]) => (
            <div key={q}>
              <dt>{q}</dt>
              <dd>
                {a}
                {href && (
                  <>
                    {" "}
                    <Link to={href}>{label}</Link>
                  </>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </Section>
  );
}

export function Close(): ReactNode {
  return (
    <Section id="get" className={styles.close}>
      <div className={styles.closeHead}>
        <div>
          <h2>Get Tiddly on every device</h2>
          <p>One app for macOS, Windows, Linux, iOS and Android.</p>
        </div>
        <div className={styles.closeActions}>
          <Link className={`button button--primary ${styles.xl}`} to="/download/">
            Download Tiddly
          </Link>
          <Link className={styles.community} href={DISCORD_INVITE_URL}>
            Join the Discord
          </Link>
        </div>
      </div>
      <p className={styles.name} aria-hidden="true">
        tiddly
      </p>
    </Section>
  );
}
