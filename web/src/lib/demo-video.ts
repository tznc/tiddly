import { existsSync } from "node:fs";
import { join } from "node:path";

export type DemoVideo = { src: string; poster: string | null };

/**
 * The landing page's demo video, if Deploy Web rendered it into `<staticDir>/video/`
 * (web/demo). Runs at build time only: the file is absent on PR previews and when the
 * recording failed, and the page then leaves the video out.
 */
export const demoVideo = (staticDir: string): DemoVideo | null => {
  if (!existsSync(join(staticDir, "video/demo.mp4"))) return null;
  return {
    src: "/video/demo.mp4",
    poster: existsSync(join(staticDir, "video/demo-poster.jpg")) ? "/video/demo-poster.jpg" : null,
  };
};
