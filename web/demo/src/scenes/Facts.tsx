import { AbsoluteFill, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Backdrop } from "../components/Backdrop.tsx";
import { Headline } from "../components/Headline.tsx";
import { C, TEXT } from "../theme.ts";

// The landing page's FAQ and the docs' intro.
const FACTS = [
  "No account, no cloud",
  "Standard TiddlyWiki folders",
  "Opens Obsidian vaults",
  "Opens Logseq graphs",
  "Fully programmable",
  "Exports to one HTML file",
];

/** The facts slam in one per beat. */
export function Facts() {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill>
      <Backdrop hue={2} />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 64 }}>
        <Headline eyebrow="tiddlers/*.tid" title="Notes are files on your device." size={92} align="center" />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 520px)", gap: 24 }}>
          {FACTS.map((fact, i) => {
            const p = spring({ frame: frame - 14 - i * 6, fps, config: { damping: 13, mass: 0.5 } });
            return (
              <div
                key={fact}
                style={{
                  fontFamily: TEXT,
                  fontWeight: 500,
                  fontSize: 34,
                  color: C.fg,
                  padding: "30px 32px",
                  borderRadius: 16,
                  background: C.surface,
                  boxShadow: `0 0 0 1px ${C.line}, inset 5px 0 0 ${C.brand}, 0 12px 32px -12px rgba(29,28,46,0.22)`,
                  opacity: Math.min(1, p * 2),
                  transform: `scale(${1.5 - p * 0.5})`,
                }}
              >
                {fact}
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
