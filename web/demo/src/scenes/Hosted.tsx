import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Backdrop } from "../components/Backdrop.tsx";
import { fadeIn, Headline } from "../components/Headline.tsx";
import { C, DISPLAY, MONO, TEXT } from "../theme.ts";

// The figure of the home page's hosted section: one note, readable on the
// devices and encrypted on the service between them.
const NOTE = { title: "Reading list", text: "Started The Dispossessed. Notes go in Le Guin." };
const STOPS = [
  { place: "On your computer", ...NOTE },
  { place: "On the Tiddly service", title: "x7Rk0 aW2nE", text: "u8Jq2 0fXv9 Zr4Lw pT7cN e1Hsa", encrypted: true },
  { place: "On your phone", ...NOTE },
];
/** Frames between one stop's entrance and the next. */
const STEP = 34;

/** The note goes from the computer, through the service, to the phone. */
export function Hosted() {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill>
      <Backdrop hue={2} />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 72 }}>
        <Headline
          eyebrow="hosted service"
          title="Sync on every platform, end-to-end encrypted."
          mute="Publish the notes you choose as a website."
          size={76}
          align="center"
        />
        <div style={{ display: "flex", alignItems: "center" }}>
          {STOPS.map(({ place, title, text, encrypted }, i) => {
            const p = fadeIn(frame, 40 + i * STEP, 30);
            return (
              <div key={place} style={{ display: "flex", alignItems: "center", opacity: p }}>
                {i > 0 ? <div style={{ width: 72 * p, borderTop: `4px dashed ${C.brand}` }} /> : null}
                <div
                  style={{
                    width: 480,
                    height: 270,
                    boxSizing: "border-box",
                    padding: "32px 36px",
                    borderRadius: 18,
                    background: C.surface,
                    boxShadow: `0 0 0 ${encrypted ? 3 : 1}px ${encrypted ? C.accent : C.line}, 0 12px 32px -12px rgba(29,28,46,0.22)`,
                    color: encrypted ? C.mute : C.fg,
                    fontFamily: encrypted ? MONO : TEXT,
                    fontSize: 30,
                    lineHeight: 1.4,
                  }}
                >
                  <div style={{ fontFamily: TEXT, fontSize: 24, color: C.mute }}>{place}</div>
                  <div
                    style={{
                      margin: "18px 0 8px",
                      fontFamily: encrypted ? MONO : DISPLAY,
                      fontSize: 40,
                      fontWeight: 500,
                    }}
                  >
                    {title}
                  </div>
                  {text}
                </div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
