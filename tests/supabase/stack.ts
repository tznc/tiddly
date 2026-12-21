// The local Supabase stack (`npx supabase start`) these suites run against. They fail,
// never skip, when it is missing: run them with `npm run test:supabase`.
const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: start the local Supabase stack and export it.`);
  return value;
};

export const SUPABASE_URL = required("TIDDLY_SUPABASE_URL");
export const ANON_KEY =
  process.env.TIDDLY_SUPABASE_ANON_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
export const SERVICE_KEY =
  process.env.TIDDLY_SUPABASE_SERVICE_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

/** A new account; `paid` gives it an active subscription, as Stripe's webhook would. */
export const signUpUser = async (paid: boolean, prefix = "user"): Promise<{ token: string; userId: string }> => {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: ANON_KEY, "content-type": "application/json" },
    body: JSON.stringify({ email: `${prefix}-${crypto.randomUUID()}@test.local`, password: "password123" }),
  });
  const session = await res.json();
  if (paid) {
    await fetch(`${SUPABASE_URL}/rest/v1/entitlements`, {
      method: "POST",
      headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ user_id: session.user.id, status: "active", current_period_end: "2099-01-01T00:00:00Z" }),
    });
  }
  return { token: session.access_token as string, userId: session.user.id as string };
};

/** A new account's access token. */
export const signUp = async (paid: boolean, prefix = "user"): Promise<string> => (await signUpUser(paid, prefix)).token;

/** POSTs a row through PostgREST as the service role, past RLS. */
export const insertAsService = async (table: string, row: Record<string, unknown>) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
    method: "POST",
    headers: {
      apikey: SERVICE_KEY,
      authorization: `Bearer ${SERVICE_KEY}`,
      "content-type": "application/json",
      prefer: "return=minimal",
    },
    body: JSON.stringify(row),
  });
  if (!res.ok) throw new Error(`${table}: ${res.status} ${await res.text()}`);
};
