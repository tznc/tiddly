/** Built to `$:/plugins/tiddly-app-workshop/frame.js` (module-type: startup). */
import { type FrameTw, startFrame } from "./frame";
import { FRAME_QUERY, NETWORK_QUERY } from "./protocol";

declare const exports: Record<string, unknown>;
declare const $tw: FrameTw;

exports.name = "tiddly-workshop-frame";
exports.platforms = ["browser"];
exports.after = ["render"];
exports.synchronous = true;
exports.startup = () => {
  const query = window.location.search.slice(1).split("&");
  if (query.includes(FRAME_QUERY)) startFrame(window, $tw, query.includes(NETWORK_QUERY));
};
