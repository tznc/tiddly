import { describe, expect, it, vi } from "vitest";

import { completeSignIn, OAUTH_REDIRECT, startGoogleSignIn, type OAuthClient } from "../src/sync/oauth";

const fakeClient = (overrides: Partial<OAuthClient["auth"]> = {}) => {
  const auth: OAuthClient["auth"] = {
    signInWithOAuth: vi.fn(async () => ({ data: { url: "https://accounts.example/authorize" }, error: null })),
    exchangeCodeForSession: vi.fn(async () => ({ error: null })),
    ...overrides,
  };
  return { auth } as OAuthClient;
};

describe("Google sign-in", () => {
  it("opens Google in the browser with the app's redirect, without navigating the webview", async () => {
    const client = fakeClient();
    const open = vi.fn(async () => {});
    await startGoogleSignIn(client, open);
    expect(client.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: OAUTH_REDIRECT, skipBrowserRedirect: true },
    });
    expect(open).toHaveBeenCalledWith("https://accounts.example/authorize");
  });

  it("on the web, returns to the page it started from", async () => {
    const client = fakeClient();
    const open = vi.fn(async () => {});
    await startGoogleSignIn(client, open, "https://tiddly.app/try/");
    expect(client.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: "https://tiddly.app/try/", skipBrowserRedirect: true },
    });
    expect(open).toHaveBeenCalledWith("https://accounts.example/authorize");
  });

  it("fails when Supabase cannot start the flow", async () => {
    const client = fakeClient({
      signInWithOAuth: vi.fn(async () => ({ data: { url: null }, error: new Error("provider is not enabled") })),
    });
    await expect(startGoogleSignIn(client, vi.fn())).rejects.toThrow("provider is not enabled");
  });

  it("exchanges the code from the redirect for a session", async () => {
    const client = fakeClient();
    expect(await completeSignIn(client, `${OAUTH_REDIRECT}?code=abc`)).toBe(true);
    expect(client.auth.exchangeCodeForSession).toHaveBeenCalledWith("abc");
  });

  it("ignores other links", async () => {
    const client = fakeClient();
    expect(await completeSignIn(client, "tiddly://open?wiki=1")).toBe(false);
    expect(client.auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("reports an error the provider sent back", async () => {
    const client = fakeClient();
    await expect(
      completeSignIn(client, `${OAUTH_REDIRECT}?error=access_denied&error_description=User+cancelled`),
    ).rejects.toThrow("User cancelled");
  });
});
