/** Fired on window when the Supabase client signs in or out, so the navbar can follow. */
export const SESSION_EVENT = "tiddly:session";

/**
 * Whether supabase-js has a session stored for this project. It lets every page's
 * navbar show the right link without loading supabase-js.
 */
export const hasStoredSession = (storage: Pick<Storage, "getItem">, supabaseUrl: string): boolean =>
  supabaseUrl !== "" && storage.getItem(`sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`) !== null;
