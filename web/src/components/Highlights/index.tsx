import Link from "@docusaurus/Link";
import useBaseUrl from "@docusaurus/useBaseUrl";
import ThemedImage from "@theme/ThemedImage";
import type { ReactNode } from "react";
import Section from "../Section";
import { FileFigure } from "../Tour";
import styles from "./styles.module.css";

type Point = [title: string, text: ReactNode];

function Points({ points }: { points: Point[] }): ReactNode {
  return (
    <dl className={styles.points}>
      {points.map(([title, text]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

const FILES: Point[] = [
  [
    "Obsidian vaults and Logseq graphs",
    "Tiddly reads and writes the notes in place, with frontmatter, tags, links and attachments.",
  ],
  [
    "TiddlyWiki folders",
    "Turn on Store notes as Markdown, and Tiddly saves each note as a .md file where Markdown shows it exactly.",
  ],
  [
    "Your other tools",
    <>
      Edit the same files in another editor, or <Link to="/docs/guides/git-backups/">keep them in Git</Link>.
    </>,
  ],
];

export function LocalFiles(): ReactNode {
  return (
    <Section id="files" className={styles.section} surface>
      <div className={styles.split}>
        <div>
          <h2>Your notes are Markdown files on your computer</h2>
          <p className={styles.lead}>
            Open a folder on your computer and start writing. You do not import anything or make an account, and the
            files stay where they are. <Link to="/docs/guides/markdown-folders/">Open a Markdown folder</Link>
          </p>
          <Points points={FILES} />
        </div>
        <div>
          <FileFigure />
        </div>
      </div>
    </Section>
  );
}

const HOSTED: Point[] = [
  [
    "Sync on every platform",
    "Write on one device and carry on from another. Each device keeps its own copy, so you can work offline.",
  ],
  [
    "End-to-end encrypted storage",
    "Your device encrypts notes and attachments before it uploads them. Only your linked devices and the people you invite can read them.",
  ],
  [
    "Wiki hosting",
    <>
      Choose the notes to publish, and Tiddly hosts them as a website. Published pages are public, not encrypted.{" "}
      <Link to="/docs/service/publish/">Publish a wiki</Link>
    </>,
  ],
];

// The same note at three stops: readable on both devices, encrypted on the service between them.
const STOPS = [
  { place: "On your computer", title: "Reading list", text: "Started The Dispossessed. Notes go in Le Guin." },
  {
    place: "On the Tiddly service",
    title: "x7Rk0 aW2nE",
    text: "u8Jq2 0fXv9 Zr4Lw pT7cN e1Hsa 6YkBd mQ3xo",
    encrypted: true,
  },
  { place: "On your phone", title: "Reading list", text: "Started The Dispossessed. Notes go in Le Guin." },
];

export function Hosted(): ReactNode {
  return (
    <Section id="hosted" className={styles.section}>
      <div className={styles.split}>
        <div>
          <h2>A hosted service to sync, store and publish your wiki</h2>
          <p className={styles.lead}>
            Turn it on for the wikis you choose. The others stay on your device.{" "}
            <Link to="/pricing/">Compare the plans</Link>
          </p>
          <Points points={HOSTED} />
        </div>
        <figure
          className={styles.stops}
          role="img"
          aria-label="One note on its way between devices: readable on your computer and your phone, encrypted on the Tiddly service"
        >
          {STOPS.map(({ place, title, text, encrypted }) => (
            <div key={place} className={encrypted ? styles.encrypted : styles.stop}>
              <span className={styles.place}>
                {place}
                {encrypted ? <span className={styles.lock}>Encrypted</span> : null}
              </span>
              <span className={styles.note}>{title}</span>
              <span className={styles.body}>{text}</span>
            </div>
          ))}
        </figure>
      </div>
    </Section>
  );
}

const WORKSHOP: Point[] = [
  [
    "See each change as you type",
    "Write JSX with React and Tiddly's UI kit. The preview runs beside the code, and a console shows logs and the line of each error.",
  ],
  [
    "Test without risk to your notes",
    "The preview runs in a sandbox and sees only the sample notes you give it. A plugin runs in your wiki only after you approve it.",
  ],
  [
    "Share it with other wikis",
    <>
      Export the plugin, or <Link to="/docs/service/registry/">publish it to the registry</Link> for the community to
      install.
    </>,
  ],
];

export function Workshop(): ReactNode {
  const image = useBaseUrl("/img/plugins/tiddly-workshop-");
  return (
    <Section id="workshop" className={styles.section}>
      <div className={styles.split}>
        <div>
          <h2>A workshop for TiddlyWiki plugin developers</h2>
          <p className={styles.lead}>
            Write, preview and debug a plugin inside the app, with no build tools to set up. Workshop is a preview: turn
            it on in Settings, under Plugins.
          </p>
          <Points points={WORKSHOP} />
          <p className={styles.links}>
            <Link to="/docs/reference/plugins/tiddly-workshop/">Use the workshop</Link>
            <Link to="/docs/authoring/port-plugin/">Port a TiddlyWiki plugin</Link>
          </p>
        </div>
        <ThemedImage
          className={styles.shot}
          alt="The workshop: a plugin's JSX on the left, its live preview and the console on the right"
          width={1400}
          height={880}
          loading="lazy"
          sources={{ light: `${image}light.webp`, dark: `${image}dark.webp` }}
        />
      </div>
    </Section>
  );
}
