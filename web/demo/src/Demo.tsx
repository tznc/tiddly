import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import type { ReactNode } from "react";
import { Easing } from "remotion";
import "./theme.ts";
import { End } from "./scenes/End.tsx";
import { ClipScene, type ClipSceneProps } from "./scenes/ClipScene.tsx";
import { Hosted } from "./scenes/Hosted.tsx";
import { Title } from "./scenes/Title.tsx";
import { SCENES, TRANSITION } from "./timeline.ts";
import type { Track } from "./track.ts";

// On-screen copy for the clip scenes. Claims follow the README, the landing
// page and the docs' intro; keep them in step when those change.
const COPY: Record<string, ClipSceneProps> = {
  files: { eyebrow: "local files", title: "Write a note.", mute: "It is a Markdown file on your computer." },
  ai: { eyebrow: "AI native", title: "Ask an agent.", mute: "It edits the same notes you do.", hue: 1 },
  workshop: { eyebrow: "workshop", title: "Write a plugin.", mute: "See it run as you type.", hue: 2 },
  plugins: {
    eyebrow: "plugins",
    title: "27 plugins, built in.",
    mute: "A calendar, boards, a graph and more.",
    hue: 3,
  },
};

function render(id: string, tracks: Record<string, Track>): ReactNode {
  if (id === "title") return <Title />;
  if (id === "hosted") return <Hosted />;
  if (id === "end") return <End />;
  const copy = COPY[id];
  const track = tracks[id];
  if (!copy || !track) throw new Error(`no copy or track for scene ${id}`);
  return <ClipScene {...copy} clip={id} track={track} />;
}

// Every cut is a slow cross-fade.
const timing = linearTiming({ durationInFrames: TRANSITION, easing: Easing.inOut(Easing.sin) });

export type DemoProps = { tracks: Record<string, Track> };

export function Demo({ tracks }: DemoProps) {
  return (
    <TransitionSeries>
      {SCENES.flatMap((scene, i) => [
        ...(i > 0
          ? [<TransitionSeries.Transition key={`cut-${scene.id}`} presentation={fade()} timing={timing} />]
          : []),
        <TransitionSeries.Sequence key={scene.id} durationInFrames={scene.frames}>
          {render(scene.id, tracks)}
        </TransitionSeries.Sequence>,
      ])}
    </TransitionSeries>
  );
}
