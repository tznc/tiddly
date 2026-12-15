import Link from '@docusaurus/Link';
import {useEffect, useRef, useState, type ReactNode} from 'react';
import Section from '../Section';
import styles from './styles.module.css';

const FLOW_LABEL =
  'A workflow: on save of notes tagged meeting, the workflow Meeting follow-up adds a tag, appends to the Inbox and sets a field';

type Node = {x: number; y: number; w: number; h: number; k: string; t: string; m?: string; main?: boolean};

// Each pulse starts part way along its line, so they do not move in step.
const DELAYS = [0, 1, 1.5, 2];

// One diagram per shape: wide lanes on desktop, a tall tree on a phone.
const FLOWS: {id: string; className?: string; box: string; lines: string[]; nodes: Node[]}[] = [
  {
    id: 'wl',
    className: styles.wide,
    box: '0 0 1200 400',
    lines: ['M300 200 H470', 'M730 200 C810 200 820 80 900 80', 'M730 200 H900', 'M730 200 C810 200 820 320 900 320'],
    nodes: [
      {x: 40, y: 150, w: 260, h: 100, k: 'Trigger', t: 'On save', m: '[tag[meeting]]'},
      {x: 470, y: 136, w: 260, h: 128, k: 'Workflow tiddler', t: 'Meeting follow-up', m: 'Last run 11 Dec, 09:41', main: true},
      {x: 900, y: 40, w: 260, h: 80, k: 'Action', t: 'Add tag: follow-up'},
      {x: 900, y: 160, w: 260, h: 80, k: 'Action', t: 'Append to Inbox'},
      {x: 900, y: 280, w: 260, h: 80, k: 'Action', t: 'Set field: status'},
    ],
  },
  {
    id: 'wt',
    className: styles.tall,
    box: '0 0 340 520',
    lines: ['M170 92 V150', 'M170 254 C170 300 60 300 60 350', 'M170 254 V350', 'M170 254 C170 300 280 300 280 350'],
    nodes: [
      {x: 40, y: 8, w: 260, h: 84, k: 'Trigger · on save', t: '[tag[meeting]]'},
      {x: 40, y: 150, w: 260, h: 104, k: 'Workflow tiddler', t: 'Meeting follow-up', m: 'Last run 11 Dec, 09:41', main: true},
      {x: 4, y: 350, w: 104, h: 160, k: 'Action', t: 'Add tag', m: 'follow-up'},
      {x: 118, y: 350, w: 104, h: 160, k: 'Action', t: 'Append', m: 'to Inbox'},
      {x: 232, y: 350, w: 104, h: 160, k: 'Action', t: 'Set field', m: 'status'},
    ],
  },
];

export function Workflows(): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const pause = (next: boolean) => {
    box.current?.querySelectorAll('svg').forEach((svg) => (next ? svg.pauseAnimations() : svg.unpauseAnimations()));
    setPaused(next);
  };
  // Under reduced motion the pulses hold still, part way along their lines.
  useEffect(() => {
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    box.current?.querySelectorAll('svg').forEach((svg) => svg.setCurrentTime(1.4));
    pause(true);
  }, []);

  return (
    <Section id="workflows" surface>
      <div className={styles.headRow}>
        <h2>Workflows saved as notes</h2>
        <p>
          A workflow is a tiddler with a trigger and a list of actions. Tiddly runs it on save, on a
          timer, at a set time each day, or when you press Run.
        </p>
      </div>
      <div ref={box} className={styles.diagram}>
        <button className={styles.pause} type="button" aria-pressed={paused} onClick={() => pause(!paused)}>
          {paused ? 'Play animation' : 'Pause animation'}
        </button>
        {FLOWS.map(({id, className, box: viewBox, lines, nodes}) => (
          <svg key={id} className={className} viewBox={viewBox} role="img" aria-label={FLOW_LABEL}>
            <g className={styles.lines}>
              {lines.map((d, i) => <path key={d} id={`${id}${i}`} d={d} />)}
            </g>
            {nodes.map(({x, y, w, h, k, t, m, main}) => {
              const tx = x + (w < 200 ? 14 : 22);
              return (
                <g key={t} className={main ? `${styles.node} ${styles.main}` : styles.node}>
                  <rect x={x} y={y} width={w} height={h} rx={14} />
                  <text x={tx} y={y + 34} className={styles.k}>{k}</text>
                  <text x={tx} y={y + 64} className={styles.t}>{t}</text>
                  {m ? <text x={tx} y={y + 88} className={styles.m}>{m}</text> : null}
                </g>
              );
            })}
            <g className={styles.pulses}>
              {lines.map((d, i) => (
                <circle key={d} r={5}>
                  <animateMotion dur="3s" repeatCount="indefinite" begin={`${-(DELAYS[i] ?? 0)}s`}>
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

export function Agents(): ReactNode {
  return (
    <Section id="agents" className={styles.agents} surface>
      <div className={styles.split}>
        <div className={styles.splitText}>
          <h2>Your coding agent, inside the wiki</h2>
          <p>
            On desktop, the agents panel opens a terminal in the wiki folder and starts Claude Code,
            Codex or Cursor's agent. It edits the same notes you do.
          </p>
          <ul className={styles.clis} aria-label="Agent command-line tools Tiddly can start">
            <li><code>claude</code><span>Claude Code</span></li>
            <li><code>codex</code><span>Codex</span></li>
            <li><code>cursor-agent</code><span>Cursor</span></li>
          </ul>
          <p className={styles.note}>You install the agent you use. Tiddly finds it on your PATH.</p>
        </div>
        <figure className={styles.term} role="img" aria-label="The agents panel running Claude Code in the Field notes folder">
          <div className={styles.tabs}><span className={styles.on}>Claude</span><span>+ Codex</span><span>+ Cursor</span></div>
          <pre className={styles.termBody}><code>
            <span className={styles.dim}>~/Field notes</span> <span className={styles.ok}>$</span>{' claude\n'}
            <span className={styles.dim}>Working in ~/Field notes (412 notes)</span>{'\n\n'}
            <span className={styles.you}>{"> Summarise this week's journal into a note called Week 50"}</span>{'\n\n'}
            {['Read  Journal 11 December.md', 'Read  Journal 10 December.md', 'Read  Journal 9 December.md', 'Write Week 50.md'].map((line) => (
              <span key={line}><span className={styles.ok}>●</span>{` ${line}\n`}</span>
            ))}
            {'\nWeek 50 links the three journal entries and\nlists the two open follow-ups from Monday.\n'}
            <span className={styles.cur}>▌</span>
          </code></pre>
        </figure>
      </div>
    </Section>
  );
}

const QUESTIONS = [
  ['Which devices does Tiddly run on?', 'macOS, Windows and Linux on desktop, and iOS and Android on phones and tablets. The wiki format is the same on all of them.'],
  ['Is my wiki still a normal TiddlyWiki?', 'Yes. Each wiki is a standard TiddlyWiki folder that TiddlyWiki on Node.js can open.'],
  ['Does Tiddly work with Markdown and Obsidian?', 'Yes. Tiddly is fully Markdown compatible. On a computer, open an Obsidian vault and Tiddly reads and writes its notes in place, with frontmatter, tags, links and attachments.'],
  ['Do I need an account?', 'No. There is no account and no cloud. Notes are files on your device.'],
  ['Does Tiddly sync between devices?', 'Not yet. On a computer, a wiki is a plain folder, so any tool that syncs folders can carry it. On a phone, Tiddly keeps each wiki inside the app.'],
  ['Can I import tiddlers from another wiki?', 'On desktop, drop tiddlers exported from another TiddlyWiki on the window. Tiddly lists them and imports them after you confirm.'],
];

export function Questions(): ReactNode {
  return (
    <Section id="faq" className={styles.faq}>
      <div className={styles.split}>
        <div className={styles.splitText}>
          <h2>Questions about Tiddly</h2>
          <p>Short answers. The rest is in the folder: open it and look.</p>
        </div>
        <dl className={styles.faqList}>
          {QUESTIONS.map(([q, a]) => (
            <div key={q}><dt>{q}</dt><dd>{a}</dd></div>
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
        <Link className={`button button--primary ${styles.xl}`} to="/download/">Download Tiddly</Link>
      </div>
      <p className={styles.name} aria-hidden="true">tiddly</p>
    </Section>
  );
}
