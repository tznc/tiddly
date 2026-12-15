import { AbsoluteFill, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Backdrop } from "../components/Backdrop.tsx";
import { Headline } from "../components/Headline.tsx";
import { Logo } from "../components/Logo.tsx";

/** The icon and the site's headline. */
export function Title() {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame, fps, config: { damping: 11, mass: 0.7 } });
  return (
    <AbsoluteFill>
      <Backdrop hue={1} />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 48 }}>
        <Logo size={190} style={{ transform: `scale(${p}) rotate(${(1 - p) * -20}deg)`, opacity: p }} />
        <Headline title="TiddlyWiki for desktop and mobile." mute="Fully Markdown compatible." size={84} align="center" delay={8} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
