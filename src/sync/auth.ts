import {
  createClient,
  type Session,
  type SupabaseClient,
} from "@supabase/supabase-js";

import { syncSetAuth, type SyncAuth } from "../lib/api";

/**
 * Sign-in for sync. supabase-js owns the session (sign-in, refresh,
 * persistence); every change is handed to the Rust side, which makes the
 * actual sync requests.
 */

export interface SupabaseConfig {
  projectUrl: string;
  apiKey: string;
}

const env = import.meta.env as Record<string, string | undefined>;

/** `null` when the build has no Supabase project configured: sync is hidden. */
export const supabaseConfig: SupabaseConfig | null =
  env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY
    ? { projectUrl: env.VITE_SUPABASE_URL, apiKey: env.VITE_SUPABASE_ANON_KEY }
    : null;

export const supabase: SupabaseClient | null = supabaseConfig
  ? createClient(supabaseConfig.projectUrl, supabaseConfig.apiKey, {
      // PKCE: Google sign-in returns through a deep link on the desktop
      // (see oauth.ts), and to the page's own URL on the web.
      auth: { flowType: "pkce", detectSessionInUrl: env.MODE === "web" },
    })
  : null;

// e2e builds only (VITE_E2E=1): the two-device spec signs in by handing a
// test session to this client, because Google cannot be driven in a test.
if (env.VITE_E2E === "1" && supabase) {
  (window as unknown as { __tiddlySupabase?: SupabaseClient }).__tiddlySupabase = supabase;
}

/** The part of the Supabase client that `connectAuth` uses. */
export interface AuthClient {
  auth: {
    onAuthStateChange: (
      callback: (
        event: string,
        session: Pick<Session, "access_token"> | null,
      ) => void,
    ) => { data: { subscription: { unsubscribe: () => void } } };
  };
}

/** Forwards every session change to `setAuth`, then calls `onChange`. Returns a disconnect function. */
export const connectAuth = (
  client: AuthClient,
  config: SupabaseConfig,
  setAuth: (auth: SyncAuth | null) => Promise<void> = syncSetAuth,
  onChange: () => void = () => {},
) => {
  const { data } = client.auth.onAuthStateChange((_event, session) => {
    const auth = session
      ? { ...config, accessToken: session.access_token }
      : null;
    void setAuth(auth).then(onChange, (error: unknown) => {
      console.error(
        "[tiddly] sync: could not pass the session to the app",
        error,
      );
    });
  });
  return () => data.subscription.unsubscribe();
};
