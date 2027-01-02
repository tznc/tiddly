import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { Icon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { GOOGLE_ICON } from "../../../../src/lib/google-icon";
import styles from "@site/src/pages/account.module.css";

/** The Supabase session: undefined while loading, null when signed out. */
export const useSession = (client: SupabaseClient): Session | null | undefined => {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    void client.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = client.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, [client]);
  return session;
};

export const SignIn = ({ client }: { client: SupabaseClient }): ReactNode => {
  const [error, setError] = useState<string | null>(null);
  const signIn = async () => {
    const { error: failed } = await client.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.href },
    });
    if (failed) setError(failed.message);
  };
  return (
    <section className={styles.card}>
      <h2>Sign in</h2>
      <p>Sign in with the account you use for Tiddly Sync.</p>
      <button type="button" className="button button--primary" onClick={() => void signIn()}>
        <Icon iconNode={GOOGLE_ICON} className="sign-in-icon" size={16} />
        Continue with Google
      </button>
      {error ? <p className={styles.error}>{error}</p> : null}
    </section>
  );
};
