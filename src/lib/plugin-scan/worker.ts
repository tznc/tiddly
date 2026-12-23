// Web Worker entry: checks a plugin away from the page, so a hard file cannot freeze the app.
import { scanPack } from "./index";

addEventListener("message", (event: MessageEvent<Record<string, string>>) => postMessage(scanPack(event.data)));
