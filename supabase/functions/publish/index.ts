// POST { action, ... } with the user's Supabase JWT; see handler.ts.
// Needs R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY
// (an R2 API token scoped to the publish bucket).

import { createClient } from "npm:@supabase/supabase-js@2";
import { s3Store, supabaseDb } from "./adapters.ts";
import { handlePublish, type PublishDb, type PublishStore } from "./handler.ts";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
};

export const handleRequest = async (
  req: Request,
  { getUser, db, store }: { getUser: (authorization: string) => Promise<string | null>; db: PublishDb; store: PublishStore },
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
    endpoint: env("R2_ENDPOINT"),
    bucket: env("R2_BUCKET"),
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
