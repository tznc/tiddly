import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { Backdrop } from "../components/Backdrop.tsx";
import { fadeIn, Headline } from "../components/Headline.tsx";
import { Logo } from "../components/Logo.tsx";
import { C, DISPLAY, MONO } from "../theme.ts";

/** Icon, wordmark, line and URL. */
export function End() {
  const frame = useCurrentFrame();
  const p = fadeIn(frame, 0, 36);
  const url = fadeIn(frame, 40, 30);
  return (
    <AbsoluteFill>
      <Backdrop hue={3} />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 44 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 36,
            transform: `translateY(${(1 - p) * 16}px)`,
            opacity: p,
          }}
        >
          <Logo size={160} />
          <span style={{ fontFamily: DISPLAY, fontSize: 150, fontWeight: 500, color: C.fg, letterSpacing: "-0.04em" }}>
            tiddly
          </span>
        </div>
        <Headline
          title="Get Tiddly on every device."
          mute="macOS, Windows, Linux, iOS and Android."
          size={60}
          align="center"
          delay={16}
        />
        <div
          style={{
            fontFamily: MONO,
            fontWeight: 500,
            fontSize: 44,
            color: C.surface,
            background: C.accent,
            padding: "16px 40px",
            borderRadius: 14,
            opacity: url,
            transform: `translateY(${interpolate(url, [0, 1], [14, 0])}px)`,
          }}
        >
          tiddly.app
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
