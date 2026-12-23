/** Built to `$:/plugins/tiddly-workshop/frame.js` (module-type: startup). */
import { type FrameTw, startFrame } from "./frame";
import { FRAME_QUERY } from "./protocol";

declare const exports: Record<string, unknown>;
declare const $tw: FrameTw;

exports.name = "tiddly-workshop-frame";
exports.platforms = ["browser"];
exports.after = ["render"];
exports.synchronous = true;
exports.startup = () => {
  if (window.location.search.slice(1).split("&").includes(FRAME_QUERY)) startFrame(window, $tw);
};
