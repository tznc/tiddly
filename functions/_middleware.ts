// Cloudflare Pages middleware for tiddly.app: the Docusaurus site at the root,
// the web app beside it. src/web/router.ts holds the rules.
import {
  APP_SHELL_HEADERS,
  appAssetCacheControl,
  route,
} from "../src/web/router";
import { APP_BASE } from "../src/web/routes";

interface Context {
  request: Request;
  env: { ASSETS: { fetch: (request: Request) => Promise<Response> } };
  next: () => Promise<Response>;
}

const withHeaders = (response: Response, headers: Record<string, string>) => {
  const out = new Response(response.body, response);
  for (const [name, value] of Object.entries(headers))
    out.headers.set(name, value);
  return out;
};

export const onRequest = async ({
  request,
  env,
  next,
}: Context): Promise<Response> => {
  const url = new URL(request.url);
  // The site build has a 404.html, so Pages answers a missing path with 404
  // (without one it would serve index.html with 200).
  let probe: Response | undefined;
  const decision = await route(url.pathname, async () => {
    probe = await env.ASSETS.fetch(request);
    return probe.status !== 404;
  });

  switch (decision.kind) {
    case "redirect":
      return new Response(null, {
        status: decision.status,
        headers: { Location: decision.location + url.search },
      });
    case "app": {
      // Pages redirects /_app/index.html to /_app/, so fetch the folder.
      const shell = await env.ASSETS.fetch(new Request(new URL(APP_BASE, url)));
      return withHeaders(shell, APP_SHELL_HEADERS);
    }
    case "asset":
      if (decision.source === "app") {
        return withHeaders(await next(), {
          "Cache-Control": appAssetCacheControl(url.pathname),
        });
      }
      return probe ?? next();
    case "notFound":
      return probe ?? new Response("Not found", { status: 404 });
  }
};
