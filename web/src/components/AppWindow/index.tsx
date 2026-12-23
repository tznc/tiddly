import type { ReactNode } from "react";
import "./styles.css";

// A live HTML mock of the Tiddly window on the design tokens. It follows the site theme.
// Swap it for a real screenshot once the in-app theme ships.

const NAV = [
  { label: "Home", d: "M2 7.5 8 2l6 5.5V14H2z" },
  { label: "Inbox", d: "M2 9h3l1 2h4l1-2h3M2 9l2-6h8l2 6v5H2z", count: 3 },
  { label: "Journal", d: "M3 2h9v12H3zM6 2v12" },
  { label: "All notes", d: "M3 3h10M3 8h10M3 13h10", count: 412, on: true },
  { label: "Calendar", d: "M2 4h12v10H2zM2 7h12M5 2v3M11 2v3" },
  {
    label: "Graph",
    d: "M5.6 5.2 10.4 6M5 10l-.6-4M2 4a2 2 0 1 0 4 0 2 2 0 1 0-4 0M10 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M4 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  },
  { label: "Trash", d: "M3 4h10M6 4V2h4v2M4 4l1 10h6l1-10" },
];

const TAGS = [
  { label: "books", color: "var(--lav-400)" },
  { label: "meeting", color: "var(--amber-500)" },
  { label: "project", color: "var(--green-600)" },
  { label: "inbox" },
];

const VERSIONS = [
  { label: "Current", at: "11 Dec, 09:41", on: true },
  { label: "Checked off a book", at: "10 Dec, 22:05" },
  { label: "Added Piranesi", at: "8 Dec, 18:12" },
];

export default function AppWindow(): ReactNode {
  return (
    <div
      className="tw-app"
      role="img"
      aria-label="The Tiddly window: the Field notes wiki with its sidebar, the open note Reading list, and its version history"
    >
      <div className="tw-bar">
        <div className="tw-dots">
          <i />
          <i />
          <i />
        </div>
        <span className="tw-crumb">
          Field notes / <b>Reading list</b>
        </span>
        <div className="tw-search">
          Search notes<span className="tw-kbd">⌘K</span>
        </div>
        <div className="tw-seg">
          <span>Graph</span>
          <span>Light</span>
        </div>
      </div>
      <div className="tw-body">
        <aside className="tw-side">
          <div className="tw-wiki">
            <em>F</em>Field notes
          </div>
          {NAV.map(({ label, d, count, on }) => (
            <div key={label} className={on ? "tw-nav is-on" : "tw-nav"}>
              <svg viewBox="0 0 16 16">
                <path d={d} />
              </svg>
              {label}
              {count ? <small>{count}</small> : null}
            </div>
          ))}
          <div className="tw-head">Tags</div>
          {TAGS.map(({ label, color }) => (
            <div key={label} className="tw-tag" style={color ? ({ "--c": color } as object) : undefined}>
              {label}
            </div>
          ))}
        </aside>
        <div className="tw-river">
          <div className="tw-tabs">
            <span className="is-on">Open</span>
            <span>Recent</span>
            <span>Tagged</span>
          </div>
          <article className="tw-card">
            <div className="tw-h4">Reading list</div>
            <div className="tw-meta">
              <span className="tw-chip">books</span>
              <span className="tw-chip">inbox</span>
              <span>· edited 2 min ago</span>
            </div>
            <p>
              Started <em>The Dispossessed</em>. Notes go in <a>Le Guin</a> and the <a>Anarres glossary</a>.
            </p>
            <div className="tw-h5">Next up</div>
            <div className="tw-check is-done">
              <i />
              <span>The Left Hand of Darkness</span>
            </div>
            <div className="tw-check">
              <i />
              <span>
                Piranesi, borrowed from <a>Ana</a>
              </span>
            </div>
            <div className="tw-check">
              <i />
              <span>A Psalm for the Wild-Built</span>
            </div>
          </article>
          <article className="tw-card">
            <div className="tw-h4">Journal 11 December</div>
            <div className="tw-meta">
              <span className="tw-chip">journal</span>
              <span>· edited this morning</span>
            </div>
            <p>Moved the reading notes out of the old single-file wiki. 412 tiddlers, one folder.</p>
          </article>
        </div>
        <aside className="tw-inspect">
          <div className="tw-h6">History</div>
          {VERSIONS.map(({ label, at, on }) => (
            <div key={label} className={on ? "tw-ver is-on" : "tw-ver"}>
              <div>
                <span>{label}</span>
                <small>{at}</small>
              </div>
            </div>
          ))}
          <div className="tw-h6 tw-gap">File</div>
          <div className="tw-file">
            <b>Reading list.md</b>
            {"\n---\ntags: [books, inbox]\n---"}
          </div>
        </aside>
      </div>
    </div>
  );
}

// The same wiki in the phone app: one note, full width, with a tab bar.
export function PhoneWindow(): ReactNode {
  return (
    <div
      className="tw-app tw-phone"
      role="img"
      aria-label="The Tiddly phone app: the note Reading list from the same Field notes wiki"
    >
      <div className="tw-status">
        <span>9:41</span>
        <span className="tw-notch" />
        <span>100%</span>
      </div>
      <div className="tw-phone-bar">
        <span className="tw-back" aria-hidden="true">
          ‹
        </span>
        Field notes
      </div>
      <div className="tw-river">
        <article className="tw-card">
          <div className="tw-h4">Reading list</div>
          <div className="tw-meta">
            <span className="tw-chip">books</span>
            <span className="tw-chip">inbox</span>
          </div>
          <p>
            Started <em>The Dispossessed</em>. Notes go in <a>Le Guin</a> and the <a>Anarres glossary</a>.
          </p>
          <div className="tw-h5">Next up</div>
          <div className="tw-check is-done">
            <i />
            <span>The Left Hand of Darkness</span>
          </div>
          <div className="tw-check">
            <i />
            <span>
              Piranesi, borrowed from <a>Ana</a>
            </span>
          </div>
          <div className="tw-check">
            <i />
            <span>A Psalm for the Wild-Built</span>
          </div>
        </article>
      </div>
      <div className="tw-tabbar">
        {NAV.filter(({ label }) => ["Home", "Inbox", "All notes", "Graph"].includes(label)).map(({ label, d, on }) => (
          <span key={label} className={on ? "is-on" : undefined}>
            <svg viewBox="0 0 16 16">
              <path d={d} />
            </svg>
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}
