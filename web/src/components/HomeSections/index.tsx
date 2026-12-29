import Link from "@docusaurus/Link";
import type { ReactNode } from "react";
import type { DemoVideo } from "../../lib/demo-video";
import Section from "../Section";
import styles from "./styles.module.css";
import { DISCORD_INVITE_URL } from "@site/src/discord";

// The recorded demo (web/demo), shown only when Deploy Web rendered it.
export function Demo({ video }: { video: DemoVideo }): ReactNode {
  return (
    <Section id="demo" className={styles.demo}>
      <h2>See Tiddly at work</h2>
      <video
        className={styles.demoVideo}
        src={video.src}
        poster={video.poster ?? undefined}
        aria-label="Demo of Tiddly: writing a Markdown note, encrypted sync, asking an agent, writing a plugin and the built-in plugins"
        controls
        muted
        playsInline
        preload="metadata"
      />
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

// What agents do in a wiki: a title, then one sentence or two.
const INTEGRATIONS: [string, string][] = [
  ["Actions on a note", "Summarize a note, improve its writing or get tag suggestions from the note's own menu."],
  [
    "Tasks that are notes",
    "Write a task card, and Tiddly starts an agent for it. Turn on Boards to see the cards in columns.",
  ],
  [
    "Plugins on request",
    "An agent can write, check and preview a TiddlyWiki plugin. Nothing runs in your wiki until you approve it.",
  ],
  ["Memory you can read", "Agents keep what they learn in ordinary notes, so you can read, edit or delete it."],
];

export function AiNative(): ReactNode {
  return (
    <Section id="ai" className={styles.ai} surface>
      <div className={styles.split}>
        <div className={styles.splitText}>
          <h2>AI native: agents work inside your wiki</h2>
          <p>
            Open the agent dock beside your notes and say what you need. The orchestrator answers, or opens a chat that
            does the work. Agents read and write the same notes you do.
          </p>
          <p>
            Use your own Claude Code or Codex login on a computer, your own API key on any plan, or hosted models on
            Sync and Pro. <Link to="/docs/service/ai/">Choose an AI provider</Link>
          </p>
          <p className={styles.note}>AI Agents is a preview. Turn it on in Settings, under Plugins.</p>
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
      <dl className={styles.integrations}>
        {INTEGRATIONS.map(([title, text]) => (
          <div key={title}>
            <dt>{title}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

const QUESTIONS: [string, string, string?, string?][] = [
  [
    "Which devices does Tiddly run on?",
    "macOS, Windows and Linux. The iOS and Android apps are in preview. The wiki format is the same on all of them.",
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
    "/docs/compare/obsidian/",
    "Compare TiddlyWiki and Obsidian",
  ],
  ["Do I need an account?", "You can use a local wiki without an account. Notes are files on your device."],
  [
    "Does Tiddly sync between devices?",
    "Yes. Sync is encrypted: open File → Sync… and sign in with Google. The Free plan syncs 2 wikis, up to 10 MB, every hour. The Sync plan syncs more wikis, instantly.",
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
            <Link to="/docs/guides/open-tiddlywiki-folder/">open an existing folder</Link>,{" "}
            <Link to="/docs/compare/tiddlydesktop/">compare it with TiddlyDesktop</Link> or browse the{" "}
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
