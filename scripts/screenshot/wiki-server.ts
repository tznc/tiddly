import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

const wikiDir = join(process.cwd(), "public", "wiki");

/** Serves the built wiki over HTTP. A sandboxed frame cannot load the wiki's core from a file. */
export const serveWiki = async () => {
  const server = await new Promise<Server>((resolve) => {
    const started = createServer((request, response) => {
      const { pathname } = new URL(request.url ?? "/", "http://wiki");
      try {
        const body = readFileSync(join(wikiDir, pathname));
        response.setHeader("content-type", pathname.endsWith(".js") ? "text/javascript" : "text/html");
        response.end(body);
      } catch {
        response.statusCode = 404;
        response.end();
      }
    }).listen(0, () => resolve(started));
  });
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}/index.html`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};
