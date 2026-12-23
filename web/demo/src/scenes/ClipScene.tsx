import { AbsoluteFill, OffthreadVideo, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { Backdrop } from "../components/Backdrop.tsx";
import { fadeIn, Headline } from "../components/Headline.tsx";
import { Pointer } from "../components/Pointer.tsx";
import { cameraAt, clickAge, playbackRate, pointerAt, type Track } from "../track.ts";

export type ClipSceneProps = {
  eyebrow: string;
  title: string;
  mute: string;
  hue?: number;
};

/** Frames the clip's last frame holds before the cut. */
const TAIL = 24;

/**
 * A recorded clip of the app in a lit window under a headline, played at real
 * time where the scene allows. The camera zooms onto what the recording focused on, and the
 * pointer is drawn from the recorded track.
 */
export function ClipScene({ clip, track, eyebrow, title, mute, hue }: ClipSceneProps & { clip: string; track: Track }) {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const [width, height] = track.size;
  const rate = playbackRate(track.duration, durationInFrames - TAIL, fps);
  const t = Math.min(track.duration, (frame / fps) * rate);
  const cam = cameraAt(track, t);
  const pointer = pointerAt(track, t);
  const enter = fadeIn(frame, 0, 30);
  return (
    <AbsoluteFill>
      <Backdrop hue={hue} />
      <Headline
        eyebrow={eyebrow}
        title={title}
        mute={mute}
        inline
        size={50}
        style={{ position: "absolute", left: 260, top: 28 }}
      />
      <div
        style={{
          position: "absolute",
          left: 260,
          top: 150,
          width,
          height,
          borderRadius: 14,
          overflow: "hidden",
          border: "1px solid rgba(29,28,46,0.14)",
          boxShadow: "0 40px 100px -20px rgba(29,28,46,0.45), 0 0 80px rgba(185,168,230,0.35)",
          background: "#fff",
          opacity: enter,
          transform: `translateY(${(1 - enter) * 24}px)`,
        }}
      >
        <div
          style={{
            position: "absolute",
            width,
            height,
            transformOrigin: "0 0",
            transform: `translate(${width / 2 - cam.x * cam.scale}px, ${height / 2 - cam.y * cam.scale}px) scale(${cam.scale})`,
          }}
        >
          <OffthreadVideo src={staticFile(`clips/${clip}.mp4`)} playbackRate={rate} muted style={{ width, height }} />
          <Pointer x={pointer.x} y={pointer.y} scale={cam.scale} clickAge={clickAge(track, t)} />
        </div>
      </div>
    </AbsoluteFill>
  );
}
