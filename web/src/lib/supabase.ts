import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import useDocusaurusContext from "@docusaurus/useDocusaurusContext";

let client: SupabaseClient | null | undefined;

/**
 * The browser's Supabase client, or null when the build has no project
 * configured. Call only in the browser (inside BrowserOnly).
 */
export const useSupabase = (): SupabaseClient | null => {
  const { siteConfig } = useDocusaurusContext();
  if (client !== undefined) return client;
  const { supabaseUrl, supabaseAnonKey } = siteConfig.customFields as Record<string, string>;
  client =
    supabaseUrl && supabaseAnonKey
      ? createClient(supabaseUrl, supabaseAnonKey, { auth: { flowType: "pkce", detectSessionInUrl: true } })
      : null;
  return client;
};
