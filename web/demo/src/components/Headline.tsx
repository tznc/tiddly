import type { CSSProperties } from "react";
import { Easing, interpolate, useCurrentFrame } from "remotion";
import { C, DISPLAY, MONO } from "../theme.ts";

type Props = {
  eyebrow?: string;
  title: string;
  mute?: string;
  size?: number;
  delay?: number;
  align?: "left" | "center";
  /** Keeps the muted words on the title's line. */
  inline?: boolean;
  style?: CSSProperties;
};

/** 0 to 1 over `frames`, starting at `delay`: a slow ease-out for calm entrances. */
export function fadeIn(frame: number, delay = 0, frames = 24): number {
  return interpolate(frame - delay, [0, frames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
}

/** Headline that fades up as one line; the muted words follow a beat later. */
export function Headline({ eyebrow, title, mute, size = 84, delay = 0, align = "left", inline = false, style }: Props) {
  const words = [
    ...title.split(" ").map((text) => ({ text, mute: false })),
    ...(mute ? mute.split(" ").map((text) => ({ text, mute: true })) : []),
  ];
  const breakAt = title.split(" ").length;
  return (
    <div style={{ textAlign: align, ...style }}>
      {eyebrow ? <Eyebrow text={eyebrow} delay={delay} /> : null}
      <div
        style={{
          fontFamily: DISPLAY,
          fontWeight: 500,
          fontSize: size,
          lineHeight: 1.04,
          letterSpacing: "-0.035em",
          color: C.fg,
          marginTop: eyebrow ? (inline ? 10 : 20) : 0,
        }}
      >
        {words.map((word, i) => (
          <span key={i}>
            {i === breakAt && !inline ? <br /> : null}
            <Word text={word.text} mute={word.mute} delay={delay + 6 + (word.mute ? 12 : 0)} />{" "}
          </span>
        ))}
      </div>
    </div>
  );
}

function Word({ text, mute, delay }: { text: string; mute: boolean; delay: number }) {
  const p = fadeIn(useCurrentFrame(), delay, 30);
  return (
    <span
      style={{
        display: "inline-block",
        color: mute ? C.mute : C.fg,
        opacity: p,
        transform: `translateY(${(1 - p) * 0.15}em)`,
      }}
    >
      {text}
    </span>
  );
}

export function Eyebrow({ text, delay = 0 }: { text: string; delay?: number }) {
  return (
    <div
      style={{
        fontFamily: MONO,
        fontSize: 26,
        fontWeight: 500,
        color: C.accent,
        letterSpacing: "0.02em",
        opacity: fadeIn(useCurrentFrame(), delay, 30),
      }}
    >
      {text}
    </div>
  );
}
