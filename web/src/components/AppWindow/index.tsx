import useBaseUrl from "@docusaurus/useBaseUrl";
import ThemedImage from "@theme/ThemedImage";
import type { ReactNode } from "react";
import "./styles.css";

const NAV = [
  { label: "Home", d: "M2 7.5 8 2l6 5.5V14H2z" },
  { label: "Inbox", d: "M2 9h3l1 2h4l1-2h3M2 9l2-6h8l2 6v5H2z" },
  { label: "All notes", d: "M3 3h10M3 8h10M3 13h10", on: true },
  {
    label: "Graph",
    d: "M5.6 5.2 10.4 6M5 10l-.6-4M2 4a2 2 0 1 0 4 0 2 2 0 1 0-4 0M10 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M4 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  },
];

// The real app, as `npm run hero-shots` in e2e/ takes it.
export default function AppWindow(): ReactNode {
  const image = useBaseUrl("/img/hero/desktop-");
  return (
    <ThemedImage
      className="tw-window"
      alt="The Tiddly window: the Field notes wiki with its sidebar, the open note Reading list, and its properties"
      width={2284}
      height={1302}
      sources={{ light: `${image}light.webp`, dark: `${image}dark.webp` }}
    />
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
        {NAV.map(({ label, d, on }) => (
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
