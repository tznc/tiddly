import { describe, expect, it, vi } from "vitest";

import { connectAuth, type AuthClient } from "../src/sync/auth";

type Listener = Parameters<AuthClient["auth"]["onAuthStateChange"]>[0];

const fakeClient = () => {
  let listener: Listener = () => {};
  const unsubscribe = vi.fn();
  const client: AuthClient = {
    auth: {
      onAuthStateChange: (cb) => {
        listener = cb;
        return { data: { subscription: { unsubscribe } } };
      },
    },
  };
  return {
    client,
    emit: (session: { access_token: string } | null) =>
      listener("SIGNED_IN", session as never),
    unsubscribe,
  };
};

describe("connectAuth", () => {
  it("hands each session change to the Rust side and stops on disconnect", async () => {
    const { client, emit, unsubscribe } = fakeClient();
    const setAuth = vi.fn(async () => {});
    const onChange = vi.fn();
    const disconnect = connectAuth(
      client,
      { projectUrl: "http://sb", apiKey: "anon" },
      setAuth,
      onChange,
    );

    emit({ access_token: "t1" });
    emit(null);
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    expect(setAuth.mock.calls).toEqual([
      [{ projectUrl: "http://sb", apiKey: "anon", accessToken: "t1" }],
      [null],
    ]);
    disconnect();
    expect(unsubscribe).toHaveBeenCalled();
  });
});
