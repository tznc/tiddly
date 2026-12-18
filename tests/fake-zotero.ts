import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeZotero {
  url: string;
  /** The citekeys of each `item.export` call, in order. */
  exports: string[][];
  close: () => Promise<void>;
}

/**
 * A stand-in for Zotero 8 with Better BibTeX on localhost: the local API probe, the CAYW probe and
 * the `item.search` / `item.export` JSON-RPC methods over an in-memory library of CSL items.
 * Set `TIDDLY_ZOTERO_URL` to `url` to use it.
 */
export async function startFakeZotero(
  library: { id: string; [field: string]: unknown }[],
): Promise<FakeZotero> {
  const exports: string[][] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (request.url?.startsWith("/api/users/0/items"))
        return void response.end("[]");
      if (request.url === "/better-bibtex/cayw?probe=true")
        return void response.end("ready");
      if (request.url !== "/better-bibtex/json-rpc") {
        response.statusCode = 404;
        return void response.end("No endpoint found");
      }
      const { method, params } = JSON.parse(body) as {
        method: string;
        params: unknown[];
      };
      const reply = (result: unknown) =>
        response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
      if (method === "item.search") {
        const query = String(params[0]).toLowerCase();
        return reply(
          library
            .filter((item) =>
              JSON.stringify(item).toLowerCase().includes(query),
            )
            .map(({ id, ...item }) => ({
              ...item,
              id: `http://zotero.org/users/local/x/items/${id.toUpperCase()}`,
              citekey: id,
            })),
        );
      }
      if (method === "item.export") {
        const keys = params[0] as string[];
        exports.push(keys);
        return reply(
          JSON.stringify(library.filter((item) => keys.includes(item.id))),
        );
      }
      response.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32601, message: `no method ${method}` },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    exports,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
