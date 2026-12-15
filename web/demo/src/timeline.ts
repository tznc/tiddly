// The demo's script: scene order and length, and which scenes play a clip of
// the app recorded by `npm run demo` in e2e/ (public/clips/<id>.mp4,
// with its pointer and zoom track in <id>.json). Plain data (no JSX) so the
// tests and the asset check read it with node.

export const FPS = 30;
export const WIDTH = 1920;
export const HEIGHT = 1080;
/** Frames each cut overlaps the next scene by. */
export const TRANSITION = 20;

export type Scene = {
  id: string;
  frames: number;
  /** Plays the clip of the same id, recorded by e2e/demo/record.ts. */
  clip?: true;
};

export const SCENES: Scene[] = [
  { id: "title", frames: 150 },
  { id: "note", frames: 360, clip: true },
  { id: "agent", frames: 540, clip: true },
  { id: "palette", frames: 300, clip: true },
  { id: "board", frames: 450, clip: true },
  { id: "facts", frames: 165 },
  { id: "end", frames: 150 },
];

export const DURATION =
  SCENES.reduce((total, scene) => total + scene.frames, 0) -
  TRANSITION * (SCENES.length - 1);

/** The recorded clips the video plays, in order. */
export function clipsUsed(): string[] {
  return SCENES.filter((s) => s.clip).map((s) => s.id);
}
