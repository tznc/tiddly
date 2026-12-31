import { openUrl } from "@tauri-apps/plugin-opener";
import type { SupabaseClient } from "@supabase/supabase-js";

import { syncSignOut } from "../lib/api";
import { startGoogleSignIn } from "./oauth";

/** On the web, Google sign-in leaves the page and comes back to it. On the desktop it runs in the system browser. */
export const signInWithGoogle = (client: SupabaseClient) =>
  import.meta.env.MODE === "web"
    ? startGoogleSignIn(client, async (url) => window.location.assign(url), window.location.href)
    : startGoogleSignIn(client, openUrl);

export const signOut = async (client: SupabaseClient) => {
  // Wipe the key first: a failed server sign-out must not leave it behind.
  await syncSignOut();
  const { error } = await client.auth.signOut();
  if (error) throw error;
};
