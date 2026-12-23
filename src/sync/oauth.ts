/**
 * Google sign-in for sync. The flow runs in the system browser, not the
 * webview: Google refuses embedded webviews, and the browser already holds
 * the user's Google session. Supabase then redirects to the app's deep link
 * with a one-time code, which supabase-js exchanges for a session (PKCE: the
 * code is useless without the verifier this device kept).
 */

export const OAUTH_REDIRECT = "tiddly://auth/callback";

/** The part of the Supabase client that sign-in uses. */
export interface OAuthClient {
  auth: {
    signInWithOAuth: (credentials: {
      provider: "google";
      options: { redirectTo: string; skipBrowserRedirect: boolean };
    }) => Promise<{ data: { url: string | null }; error: Error | null }>;
    exchangeCodeForSession: (code: string) => Promise<{ error: Error | null }>;
  };
}

/** Opens Google's consent page. The desktop app returns through a deep link;
 * the web app passes the page to come back to. */
export const startGoogleSignIn = async (
  client: OAuthClient,
  open: (url: string) => Promise<void>,
  redirectTo = OAUTH_REDIRECT,
) => {
  const { data, error } = await client.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo, skipBrowserRedirect: true },
  });
  if (error || !data.url) throw error ?? new Error("Google sign-in is unavailable right now.");
  await open(data.url);
};

/** Finishes sign-in from the deep link. Returns `false` for other links. */
export const completeSignIn = async (client: OAuthClient, url: string) => {
  if (!url.startsWith(OAUTH_REDIRECT)) return false;
  const params = new URL(url).searchParams;
  const failure = params.get("error_description") ?? params.get("error");
  if (failure) throw new Error(failure);
  const code = params.get("code");
  if (!code) throw new Error("The sign-in link has no code.");
  const { error } = await client.auth.exchangeCodeForSession(code);
  if (error) throw error;
  return true;
};
