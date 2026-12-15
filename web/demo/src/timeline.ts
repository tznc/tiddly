// The demo's script: scene order and length, and which scenes play a clip of
// the app recorded by `npm run demo` in e2e/ (public/clips/<id>.mp4,
// with its pointer and zoom track in <id>.json). Plain data (no JSX) so the
// tests and the asset check read it with node.

export const FPS = 30;
export const WIDTH = 1920;
export const HEIGHT = 1080;
/** Frames each cut overlaps the next scene by. */
export const TRANSITION = 10;

export type Scene = {
  id: string;
  frames: number;
  /** Plays the clip of the same id, recorded by e2e/demo/record.ts. */
  clip?: true;
};

export const SCENES: Scene[] = [
  { id: "devices", frames: 84 },
  { id: "title", frames: 66 },
  { id: "note", frames: 210, clip: true },
  { id: "folder", frames: 135, clip: true },
  { id: "palette", frames: 135, clip: true },
  { id: "history", frames: 180, clip: true },
  { id: "views", frames: 120, clip: true },
  { id: "reminders", frames: 150, clip: true },
  { id: "trash", frames: 135, clip: true },
  { id: "facts", frames: 90 },
  { id: "end", frames: 90 },
];

export const DURATION =
  SCENES.reduce((total, scene) => total + scene.frames, 0) -
  TRANSITION * (SCENES.length - 1);

/** The recorded clips the video plays, in order. */
export function clipsUsed(): string[] {
  return SCENES.filter((s) => s.clip).map((s) => s.id);
}
