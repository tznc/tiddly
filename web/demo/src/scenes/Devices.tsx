import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Backdrop } from "../components/Backdrop.tsx";
import { Headline } from "../components/Headline.tsx";
import { C, DISPLAY, MONO } from "../theme.ts";

// The platforms Tiddly runs on (the landing page and the docs' intro).
export const PLATFORMS = ["macOS", "Windows", "Linux", "iOS", "Android"];
const BEAT = 8;

/** Cold open: each platform's name slams in on a beat, then the line. */
export function Devices() {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (frame < PLATFORMS.length * BEAT) {
    const i = Math.floor(frame / BEAT);
    const t = frame % BEAT;
    return (
      <AbsoluteFill style={{ background: i % 2 ? C.accent : C.bg, alignItems: "center", justifyContent: "center" }}>
        <div
          style={{
            fontFamily: DISPLAY,
            fontWeight: 500,
            fontSize: 230,
            letterSpacing: "-0.05em",
            color: i % 2 ? C.surface : C.fg,
            transform: `scale(${interpolate(t, [0, BEAT], [1.25, 1])})`,
          }}
        >
          {PLATFORMS[i]}
        </div>
      </AbsoluteFill>
    );
  }
  const start = PLATFORMS.length * BEAT;
  return (
    <AbsoluteFill>
      <Backdrop />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 56 }}>
        <Headline title="Your knowledge base" mute="on every device." size={116} align="center" delay={start - 4} />
        <div style={{ display: "flex", gap: 18 }}>
          {PLATFORMS.map((name, i) => {
            const p = spring({ frame: frame - start - 6 - i * 2, fps, config: { damping: 12 } });
            return (
              <div
                key={name}
                style={{
                  fontFamily: MONO,
                  fontSize: 30,
                  color: C.accent,
                  padding: "12px 24px",
                  borderRadius: 999,
                  border: "1px solid rgba(81,66,113,0.35)",
                  background: C.soft,
                  opacity: p,
                  transform: `translateY(${(1 - p) * 40}px)`,
                }}
              >
                {name}
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
