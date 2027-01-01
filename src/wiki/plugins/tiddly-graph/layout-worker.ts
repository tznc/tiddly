// Runs in a blob worker. The wiki build puts this file's code in the graph module (layout-client.ts).
import { layoutGraph, type GraphModel } from "./graph-layout";

const scope = self as unknown as Pick<Worker, "postMessage" | "addEventListener">;

scope.addEventListener("message", ({ data }: MessageEvent<{ model: GraphModel; aspect: number }>) => {
  scope.postMessage(layoutGraph(data.model, data.aspect));
});
scope.postMessage("started");
