# Demo video

The landing page's demo video, written in [Remotion](https://www.remotion.dev).
Its scenes play clips of the real app recorded by `e2e/demo/record.ts`: the
real X pointer clicks and types while ffmpeg grabs the screen, and a track per
clip notes the pointer's path, its clicks and where to zoom. Record the clips
again whenever the UI changes with `npm run demo` in `e2e/`.

`npm run build` stages the site's fonts and icon into `public/`, renders a 4K
master, then writes the 1440p `web/static/video/demo.mp4` and its poster
(gitignored). Deploy Web runs it and ships them with the site.

- `e2e/demo/record.ts`: what each clip does, and where it zooms.
- `src/timeline.ts`: scene order and length; a clip plays faster to fit.
- `src/Demo.tsx`: each clip scene's copy, and the cuts.

`npm run studio` previews it. `tests/demo/` covers the timeline and the track
math (`npx vitest run tests/demo` from the repo root).
