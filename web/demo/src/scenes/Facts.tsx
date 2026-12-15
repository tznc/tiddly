import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Backdrop } from "../components/Backdrop.tsx";
import { fadeIn, Headline } from "../components/Headline.tsx";
import { C, TEXT } from "../theme.ts";

// The landing page, the README and the agents panel's own text.
const FACTS = [
  "No account, no cloud",
  "Standard TiddlyWiki folders",
  "Claude Code or Codex",
  "Uses your existing subscription",
  "Opens Obsidian vaults",
  "Fully programmable",
];

/** The facts fade in one after another. */
export function Facts() {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill>
      <Backdrop hue={2} />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 64 }}>
        <Headline eyebrow="your knowledge base" title="Notes are files on your device." size={92} align="center" />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 520px)", gap: 24 }}>
          {FACTS.map((fact, i) => {
            const p = fadeIn(frame, 30 + i * 8, 30);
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
                  opacity: p,
                  transform: `translateY(${(1 - p) * 14}px)`,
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
