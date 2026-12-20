import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { C } from "../theme.ts";

/** Paper stage with a slow-drifting lavender glow and ruled lines, as on a page. */
export function Backdrop({ hue = 0 }: { hue?: number }) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const x = 72 + Math.sin((frame + hue * 40) / 150) * 8;
  const y = 28 + Math.cos((frame + hue * 40) / 180) * 6;
  return (
    <AbsoluteFill style={{ background: C.bg }}>
      <AbsoluteFill
        style={{
          background: `radial-gradient(60% 70% at ${x}% ${y}%, rgba(185,168,230,0.45), transparent 70%)`,
        }}
      />
      <Rules width={width} height={height} />
    </AbsoluteFill>
  );
}

/** Faint ruled lines with a lavender margin line, still so each cut stays calm. */
function Rules({ width, height }: { width: number; height: number }) {
  const gap = 54;
  const rows = Math.floor(height / gap);
  return (
    <svg width={width} height={height} style={{ position: "absolute" }}>
      {Array.from({ length: rows }, (_, i) => (
        <line
          key={i}
          x1={0}
          x2={width}
          y1={(i + 1) * gap}
          y2={(i + 1) * gap}
          stroke={C.fg}
          strokeOpacity={0.05}
          strokeWidth={2}
        />
      ))}
      <line x1={180} x2={180} y1={0} y2={height} stroke={C.brand} strokeOpacity={0.6} strokeWidth={3} />
    </svg>
  );
}
