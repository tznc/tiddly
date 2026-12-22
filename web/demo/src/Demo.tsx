import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import type { ReactNode } from "react";
import { Easing } from "remotion";
import "./theme.ts";
import { End } from "./scenes/End.tsx";
import { Facts } from "./scenes/Facts.tsx";
import { ClipScene, type ClipSceneProps } from "./scenes/ClipScene.tsx";
import { Title } from "./scenes/Title.tsx";
import { SCENES, TRANSITION } from "./timeline.ts";
import type { Track } from "./track.ts";

// On-screen copy for the clip scenes. Claims follow the README, the landing
// page and the docs' intro; keep them in step when those change.
const COPY: Record<string, ClipSceneProps> = {
  note: { eyebrow: "notes", title: "Write rough notes.", mute: "Each note is its own file." },
  agent: {
    eyebrow: "agents",
    title: "Your coding agent, inside the wiki.",
    mute: "It edits the same notes you do.",
    hue: 1,
  },
  palette: { eyebrow: "ctrl+k", title: "Find any note from one search box.", mute: "The agent's notes too.", hue: 2 },
  board: { eyebrow: "board", title: "Add a task card.", mute: "Tiddly starts an agent for it.", hue: 3 },
};

function render(id: string, tracks: Record<string, Track>): ReactNode {
  if (id === "title") return <Title />;
  if (id === "facts") return <Facts />;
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
