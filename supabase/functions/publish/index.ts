// POST { action, ... } with the user's Supabase JWT; see handler.ts.
// Needs the secrets R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY (an R2 API
// token with Object Read & Write on the publish bucket only).

import { createClient } from "npm:@supabase/supabase-js@2";
import { s3Store, supabaseDb } from "./adapters.ts";
import { handlePublish, type PublishDb, type PublishStore } from "./handler.ts";
import type { RoutesDb } from "./routes.ts";

// Not secret. The bucket must match cloudflare/pub-worker/wrangler.jsonc.
export const R2_ENDPOINT = "https://e4d0ccec97fe4877f758bb5f69dbe4a4.r2.cloudflarestorage.com";
export const R2_BUCKET = "tiddly-pub";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
};

export const handleRequest = async (
  req: Request,
  {
    getUser,
    db,
    store,
  }: {
    getUser: (authorization: string) => Promise<string | null>;
    db: PublishDb & RoutesDb;
    store: PublishStore;
  },
): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const authorization = req.headers.get("authorization");
  const user = authorization ? await getUser(authorization) : null;
  if (!user) return Response.json({ error: "sign in first" }, { status: 401, headers: CORS });
  const body = await req.json().catch(() => ({}));
  const result = await handlePublish(user, body, db, store);
  return Response.json(result.body, { status: result.status, headers: CORS });
};

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

if (import.meta.main) {
  const db = supabaseDb(createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY")));
  const store = s3Store({
    endpoint: R2_ENDPOINT,
    bucket: R2_BUCKET,
    accessKeyId: env("R2_ACCESS_KEY_ID"),
    secretAccessKey: env("R2_SECRET_ACCESS_KEY"),
  });
  const getUser = async (authorization: string) => {
    const client = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
      global: { headers: { Authorization: authorization } },
    });
    const { data } = await client.auth.getUser();
    return data.user?.id ?? null;
  };
  Deno.serve((req) => handleRequest(req, { getUser, db, store }));
}
