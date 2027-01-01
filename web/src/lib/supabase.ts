import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import useDocusaurusContext from "@docusaurus/useDocusaurusContext";
import { SESSION_EVENT } from "./session";

let client: SupabaseClient | null | undefined;

/** The browser's one Supabase client, or null when the build has no project configured. */
export const supabaseClient = (url?: string, anonKey?: string): SupabaseClient | null => {
  if (client !== undefined) return client;
  client = url && anonKey ? createClient(url, anonKey, { auth: { flowType: "pkce", detectSessionInUrl: true } }) : null;
  client?.auth.onAuthStateChange(() => window.dispatchEvent(new Event(SESSION_EVENT)));
  return client;
};

/** supabaseClient for this build. Call only in the browser (inside BrowserOnly). */
export const useSupabase = (): SupabaseClient | null => {
  const { siteConfig } = useDocusaurusContext();
  const { supabaseUrl, supabaseAnonKey } = siteConfig.customFields as Record<string, string>;
  return supabaseClient(supabaseUrl, supabaseAnonKey);
};
