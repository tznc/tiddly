import type { SupabaseClient, User } from "@supabase/supabase-js";
import { useEffect, useState } from "react";

import { Badge } from "../components/badge";
import { Button } from "../components/button";
import { GoogleIcon } from "../components/google-icon";
import { type AccountWiki, accountWikis } from "../web/open-wiki";
import { signInWithGoogle, signOut } from "./account";
import { supabase } from "./auth";
import { useSync } from "./SyncProvider";

/** Opens the Sync panel, which sets up keys and devices. */
const openSync = () => window.postMessage({ type: "tiddly:open-sync" }, "*");

/** The Settings dialog's Account tab: sign in, the account's cloud wikis, sign out.
 * `onLeave` closes the dialog before another wiki opens. */
export const AccountSettings = ({ onLeave }: { onLeave: () => void }) =>
  supabase && <Account client={supabase} onLeave={onLeave} />;

const Account = ({ client, onLeave }: { client: SupabaseClient; onLeave: () => void }) => {
  /** `undefined` until the saved session is read. */
  const [user, setUser] = useState<User | null>();
  const [started, setStarted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      setStarted(false);
    });
    return () => data.subscription.unsubscribe();
  }, [client]);

  const run = async (action: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  const signIn = () =>
    run(async () => {
      await signInWithGoogle(client);
      setStarted(true);
    });

  if (user === undefined) return null;
  return (
    <>
      {user ? (
        <>
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Signed in as</p>
              <p className="truncate text-sm font-medium">{user.email}</p>
            </div>
            <Button
              variant="outline"
              className="max-sm:min-h-11"
              disabled={busy}
              onClick={() => run(() => signOut(client))}
            >
              Sign out
            </Button>
          </div>
          <CloudWikis key={user.id} client={client} onLeave={onLeave} />
        </>
      ) : (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-muted-foreground">
            {started
              ? "Finish signing in in your browser, then come back here."
              : "Sign in to open the wikis you keep in your account."}
          </p>
          <Button className="max-sm:min-h-11" disabled={busy} onClick={signIn}>
            <GoogleIcon />
            Continue with Google
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </>
  );
};

const CloudWikis = ({ client, onLeave }: { client: SupabaseClient; onLeave: () => void }) => {
  const status = useSync()?.state.status;
  const [wikis, setWikis] = useState<AccountWiki[] | "failed" | null>(null);

  useEffect(() => {
    let live = true;
    accountWikis(client).then(
      (found) => live && setWikis(found),
      () => live && setWikis("failed"),
    );
    return () => {
      live = false;
    };
  }, [client]);

  const open = (id: string) => {
    onLeave(); // The wiki may ask about unsaved changes, and the dialog would cover that.
    window.postMessage({ type: "tiddly:open-wiki", id }, "*");
  };

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Cloud wikis</h3>
      {status?.signedIn && !status.keysReady && (
        <div className="flex items-center justify-between gap-4 text-sm">
          <span>Your wikis are encrypted. Set up sync to read them on this device.</span>
          <Button size="sm" className="max-sm:min-h-11" onClick={openSync}>
            Set up sync
          </Button>
        </div>
      )}
      {wikis === null && <p className="text-sm text-muted-foreground">Loading…</p>}
      {wikis === "failed" && (
        <p role="alert" className="text-sm text-destructive">
          Your cloud wikis could not be loaded.
        </p>
      )}
      {Array.isArray(wikis) && wikis.length === 0 && (
        <p className="text-sm text-muted-foreground">No cloud wikis yet.</p>
      )}
      {Array.isArray(wikis) && wikis.length > 0 && (
        <ul className="flex flex-col divide-y rounded-md border">
          {wikis.map(({ id, name }) => (
            <li key={id} className="flex min-h-12 items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 truncate">{name}</span>
              {id === status?.linkedWikiId ? (
                <Badge variant="secondary">Open now</Badge>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="max-sm:min-h-11"
                  aria-label={`Open ${name}`}
                  onClick={() => open(id)}
                >
                  Open
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
