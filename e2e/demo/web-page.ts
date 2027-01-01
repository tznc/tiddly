// The web page in the pictures of the Web browser plugin.
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Running } from "../harness.ts";
import { WEB_PAGE } from "./plugin-notes.ts";

/** Leads every plain http address of an app launched after this to the page, so it has an address without a network. */
export async function serveWebPage(): Promise<Server> {
  const site = createServer((_, response) =>
    response.setHeader("content-type", "text/html; charset=utf-8").end(WEB_PAGE.html),
  );
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  process.env.http_proxy = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  return site;
}

/** The web page is a view of its own over the app's, so only the screen shows both. */
export async function captureScreen(running: Running, win: string, png: string): Promise<void> {
  const place = execFileSync("xdotool", ["getwindowgeometry", "--shell", win], { encoding: "utf8" });
  const [x, y, width, height] = ["X", "Y", "WIDTH", "HEIGHT"].map((key) =>
    Number(place.match(new RegExp(`^${key}=(\\d+)`, "m"))?.[1]),
  ) as [number, number, number, number];
  const page = await running.page.evaluate<number>("window.innerHeight * window.devicePixelRatio");
  execFileSync("import", ["-window", "root", "-crop", `${width}x${page}+${x}+${y + height - page}`, "+repage", png]);
}
