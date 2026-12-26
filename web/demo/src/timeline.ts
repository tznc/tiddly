// The demo's script, one scene for each highlighted section of the home page: scene order and length, and which scenes play a clip of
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
  { id: "title", frames: 105 },
  { id: "files", frames: 390, clip: true },
  { id: "hosted", frames: 240 },
  { id: "ai", frames: 390, clip: true },
  { id: "workshop", frames: 420, clip: true },
  { id: "plugins", frames: 420, clip: true },
  { id: "end", frames: 120 },
];

export const DURATION = SCENES.reduce((total, scene) => total + scene.frames, 0) - TRANSITION * (SCENES.length - 1);

/** The recorded clips the video plays, in order. */
export function clipsUsed(): string[] {
  return SCENES.filter((s) => s.clip).map((s) => s.id);
}
