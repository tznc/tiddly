// The local Supabase stack (`npx supabase start`) for specs that sync. The
// app must be built against it: see README.md, "Sync specs".
const ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const SERVICE_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

export const supabaseUrl = process.env.TIDDLY_SUPABASE_URL;
// These specs fail, never skip, without the stack: `npm run test:supabase` runs them.
if (!supabaseUrl) throw new Error("TIDDLY_SUPABASE_URL is not set: start the local Supabase stack and export it.");

export interface TestSession {
  access_token: string;
  refresh_token: string;
}

/** A new account with an active subscription, as Stripe's webhook would leave it. */
export async function paidUser(): Promise<TestSession> {
  const { session, userId } = await signUp();
  await grantSubscription(userId);
  return session;
}

/** A new account without a subscription, and its email. */
export async function freeUser(): Promise<{ session: TestSession; email: string }> {
  const { session, email } = await signUp();
  return { session, email };
}

async function signUp(): Promise<{ session: TestSession; userId: string; email: string }> {
  const email = `e2e-${crypto.randomUUID()}@test.local`;
  const res = await fetch(`${supabaseUrl}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: ANON_KEY, "content-type": "application/json" },
    body: JSON.stringify({ email, password: "password123" }),
  });
  if (!res.ok) throw new Error(`sign-up failed: ${res.status} ${await res.text()}`);
  const session = await res.json();
  return {
    session: { access_token: session.access_token, refresh_token: session.refresh_token },
    userId: session.user.id,
    email,
  };
}

async function grantSubscription(userId: string): Promise<void> {
  const grant = await fetch(`${supabaseUrl}/rest/v1/entitlements`, {
    method: "POST",
    headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ user_id: userId, status: "active", current_period_end: "2099-01-01T00:00:00Z" }),
  });
  if (!grant.ok) throw new Error(`entitlement failed: ${grant.status} ${await grant.text()}`);
}

/** Every object in the sync asset bucket, downloaded with the service key. */
export async function storedAssets(): Promise<Buffer[]> {
  const headers = { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, "content-type": "application/json" };
  const list = async (prefix: string) => {
    const res = await fetch(`${supabaseUrl}/storage/v1/object/list/wiki-assets`, {
      method: "POST",
      headers,
      body: JSON.stringify({ prefix, limit: 1000 }),
    });
    if (!res.ok) throw new Error(`listing assets failed: ${res.status} ${await res.text()}`);
    return (await res.json()) as { name: string; id: string | null }[];
  };
  const objects: Buffer[] = [];
  for (const folder of await list("")) {
    for (const object of await list(folder.name)) {
      const res = await fetch(
        `${supabaseUrl}/storage/v1/object/authenticated/wiki-assets/${folder.name}/${object.name}`,
        { headers },
      );
      objects.push(Buffer.from(await res.arrayBuffer()));
    }
  }
  return objects;
}
