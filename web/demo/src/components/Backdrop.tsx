import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { C } from "../theme.ts";

/** Paper stage with a slow-drifting lavender glow and ruled lines, as on a page. */
export function Backdrop({ hue = 0 }: { hue?: number }) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const x = 72 + Math.sin((frame + hue * 40) / 60) * 12;
  const y = 28 + Math.cos((frame + hue * 40) / 75) * 10;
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

/** Faint ruled lines that draw in from the right, with a lavender margin line. */
function Rules({ width, height }: { width: number; height: number }) {
  const frame = useCurrentFrame();
  const gap = 54;
  const rows = Math.floor(height / gap);
  return (
    <svg width={width} height={height} style={{ position: "absolute" }}>
      {Array.from({ length: rows }, (_, i) => {
        const draw = interpolate(frame, [i, 20 + i], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
        const y = (i + 1) * gap;
        return <line key={i} x1={width} x2={width - width * draw} y1={y} y2={y} stroke={C.fg} strokeOpacity={0.05} strokeWidth={2} />;
      })}
      <line x1={180} x2={180} y1={0} y2={height * interpolate(frame, [0, 24], [0, 1], { extrapolateRight: "clamp" })} stroke={C.brand} strokeOpacity={0.6} strokeWidth={3} />
    </svg>
  );
}
