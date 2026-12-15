import { linearTiming, type TransitionPresentation, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { slide } from "@remotion/transitions/slide";
import { wipe } from "@remotion/transitions/wipe";
import type { ReactNode } from "react";
import { Easing } from "remotion";
import "./theme.ts";
import { Devices } from "./scenes/Devices.tsx";
import { End } from "./scenes/End.tsx";
import { Facts } from "./scenes/Facts.tsx";
import { ClipScene, type ClipSceneProps } from "./scenes/ClipScene.tsx";
import { Title } from "./scenes/Title.tsx";
import { SCENES, TRANSITION } from "./timeline.ts";
import type { Track } from "./track.ts";

// On-screen copy for the clip scenes. Claims follow the README, the landing
// page and the docs' intro; keep them in step when those change.
const COPY: Record<string, ClipSceneProps> = {
  note: { eyebrow: "rich editor", title: "Write in a rich editor.", mute: "Stored as wikitext." },
  folder: { eyebrow: "tiddlers/*.tid", title: "Each note is its own file.", mute: "In a folder you own.", hue: 1 },
  palette: { eyebrow: "ctrl+k", title: "Find any note from one search box.", mute: "Titles and text.", hue: 2 },
  history: { eyebrow: "version history", title: "Every save is kept.", mute: "Compare, then restore.", hue: 3 },
  views: { eyebrow: "views", title: "Journal and Calendar views.", mute: "Events are tiddlers too.", hue: 1 },
  reminders: { eyebrow: "reminders", title: "Set a reminder.", mute: "Once or on repeat.", hue: 2 },
  trash: { eyebrow: "trash", title: "Deleted notes are kept.", mute: "Restore them from Trash." },
};

function render(id: string, tracks: Record<string, Track>): ReactNode {
  if (id === "devices") return <Devices />;
  if (id === "title") return <Title />;
  if (id === "facts") return <Facts />;
  if (id === "end") return <End />;
  const copy = COPY[id];
  const track = tracks[id];
  if (!copy || !track) throw new Error(`no copy or track for scene ${id}`);
  return <ClipScene {...copy} clip={id} track={track} />;
}

// Cuts cycle through fast slides and wipes, eased hard for a whip feel.
const timing = linearTiming({ durationInFrames: TRANSITION, easing: Easing.bezier(0.7, 0, 0.3, 1) });
// biome-ignore lint/suspicious/noExplicitAny: each presentation has its own props type.
const CUTS: TransitionPresentation<any>[] = [
  slide({ direction: "from-right" }),
  wipe({ direction: "from-left" }),
  slide({ direction: "from-bottom" }),
  wipe({ direction: "from-top-right" }),
  slide({ direction: "from-left" }),
  fade(),
];

export type DemoProps = { tracks: Record<string, Track> };

export function Demo({ tracks }: DemoProps) {
  return (
    <TransitionSeries>
      {SCENES.flatMap((scene, i) => [
        ...(i > 0
          ? [<TransitionSeries.Transition key={`cut-${scene.id}`} presentation={CUTS[i % CUTS.length]!} timing={timing} />]
          : []),
        <TransitionSeries.Sequence key={scene.id} durationInFrames={scene.frames}>
          {render(scene.id, tracks)}
        </TransitionSeries.Sequence>,
      ])}
    </TransitionSeries>
  );
}
