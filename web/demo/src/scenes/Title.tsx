import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Backdrop } from "../components/Backdrop.tsx";
import { fadeIn, Headline } from "../components/Headline.tsx";
import { Logo } from "../components/Logo.tsx";

/** The icon and the site's headline, faded in slowly from the paper. */
export function Title() {
  const p = fadeIn(useCurrentFrame(), 6, 40);
  return (
    <AbsoluteFill>
      <Backdrop hue={1} />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 48 }}>
        <Logo size={190} style={{ opacity: p, transform: `translateY(${(1 - p) * 16}px)` }} />
        <Headline
          title="Personal knowledge management,"
          mute="made truly personal on every device."
          size={84}
          align="center"
          delay={24}
        />
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
