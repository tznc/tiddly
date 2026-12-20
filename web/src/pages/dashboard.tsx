import BrowserOnly from '@docusaurus/BrowserOnly';
import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import type {Session, SupabaseClient} from '@supabase/supabase-js';
import {type FormEvent, type ReactNode, useCallback, useEffect, useState} from 'react';
import {
  type AiSummary,
  checkoutReturn,
  loadAiSummary,
  openBillingPortal,
  saveSpendLimit,
} from '@site/src/lib/account';
import {useSupabase} from '@site/src/lib/supabase';
import styles from './dashboard.module.css';

const PLAN_NAMES = {free: 'Free', sync: 'Sync', pro: 'Pro'} as const;
const usd = (n: number) => n.toLocaleString('en-US', {style: 'currency', currency: 'USD'});
const day = (d: Date) => d.toLocaleDateString('en-US', {month: 'short', day: 'numeric'});
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const SignIn = ({client}: {client: SupabaseClient}): ReactNode => {
  const [error, setError] = useState<string | null>(null);
  const signIn = async () => {
    const {error: failed} = await client.auth.signInWithOAuth({
      provider: 'google',
      options: {redirectTo: window.location.href},
    });
    if (failed) setError(failed.message);
  };
  return (
    <section className={styles.card}>
      <h2>Sign in</h2>
      <p>Sign in with the account you use for Tiddly Sync.</p>
      <button type="button" className="button button--primary" onClick={() => void signIn()}>
        Continue with Google
      </button>
      {error ? <p className={styles.error}>{error}</p> : null}
    </section>
  );
};

const PlanCard = ({client, summary}: {client: SupabaseClient; summary: AiSummary}): ReactNode => {
  const [error, setError] = useState<string | null>(null);
  const manage = async () => {
    try {
      window.location.assign(await openBillingPortal(client));
    } catch (e) {
      setError(message(e));
    }
  };
  return (
    <section className={styles.card}>
      <h2>Plan: {PLAN_NAMES[summary.plan]}</h2>
      {summary.plan === 'free' ? (
        <>
          <p>Sync and hosted AI need the Sync or Pro plan.</p>
          <Link className="button button--primary" to="/pricing/">See plans</Link>
        </>
      ) : (
        <>
          <p>Change plan, update your card, see invoices or cancel in Stripe.</p>
          <button type="button" className="button button--secondary" onClick={() => void manage()}>
            Manage billing
          </button>
        </>
      )}
      {error ? <p className={styles.error}>{error}</p> : null}
    </section>
  );
};

const AiCard = ({client, summary, onSaved}: {client: SupabaseClient; summary: AiSummary; onSaved: () => void}): ReactNode => {
  const [limit, setLimit] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const cap = summary.spendLimitUsd ?? 0;
  const spent = Math.max(0, summary.billedUsd - summary.includedUsd);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSaved(false);
    try {
      await saveSpendLimit(client, limit);
      setLimit('');
      setSaved(true);
      onSaved();
    } catch (e) {
      setError(message(e));
    }
  };
  return (
    <section className={styles.card}>
      <h2>Hosted AI</h2>
      <p>
        {usd(spent)} of {usd(cap)} this month
        {summary.resetsAt ? ` · resets ${day(summary.resetsAt)}` : ''}
      </p>
      <progress className={styles.meter} max={cap || 1} value={Math.min(spent, cap || 1)} />
      {cap > 0 && spent >= cap ? (
        <p className={styles.error}>You reached your limit. Raise it to keep using hosted AI.</p>
      ) : null}
      <form className={styles.row} onSubmit={(e) => void save(e)}>
        <label htmlFor="spend-limit">Monthly limit (USD)</label>
        <input
          id="spend-limit"
          className={styles.input}
          inputMode="decimal"
          placeholder={String(cap)}
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
        />
        <button type="submit" className="button button--primary">Save</button>
      </form>
      <p className={styles.hint}>
        Prices are before tax. Calls stop at the limit until the next billing date. Set 0 to turn
        hosted AI off, or leave the field empty to go back to the $10 default.
      </p>
      {saved ? <p className={styles.hint}>Saved.</p> : null}
      {error ? <p className={styles.error}>{error}</p> : null}
    </section>
  );
};

const Account = ({client}: {client: SupabaseClient}): ReactNode => {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [summary, setSummary] = useState<AiSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const returned = checkoutReturn(window.location.search);

  useEffect(() => {
    void client.auth.getSession().then(({data}) => setSession(data.session));
    const {data} = client.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, [client]);

  const reload = useCallback(() => {
    loadAiSummary(client).then(setSummary, (e: unknown) => setError(message(e)));
  }, [client]);

  useEffect(() => {
    if (!session) return;
    reload();
    // The plan changes once the Stripe webhook lands, a few seconds after Checkout.
    if (returned !== 'success') return;
    const timer = window.setTimeout(reload, 4000);
    return () => window.clearTimeout(timer);
  }, [session, reload, returned]);

  if (session === undefined) return null;
  if (!session) return <SignIn client={client} />;
  return (
    <>
      <p className={styles.who}>
        <span>{session.user.email}</span>
        <button type="button" className={styles.link} onClick={() => void client.auth.signOut()}>
          Sign out
        </button>
      </p>
      {returned === 'success' ? (
        <p className={styles.notice}>Thanks. Your plan updates here in a few seconds.</p>
      ) : null}
      {error ? <p className={styles.error}>{error}</p> : null}
      {summary ? <PlanCard client={client} summary={summary} /> : null}
      {summary && summary.plan !== 'free' ? <AiCard client={client} summary={summary} onSaved={reload} /> : null}
    </>
  );
};

const Dashboard = (): ReactNode => {
  const client = useSupabase();
  if (!client) return <p>Accounts are not available on this build.</p>;
  return <Account client={client} />;
};

export default function DashboardPage(): ReactNode {
  return (
    <Layout title="Dashboard" description="Your Tiddly plan, billing and hosted AI spend." noFooter>
      <main className={styles.page}>
        <h1 className={styles.title}>Dashboard</h1>
        <BrowserOnly>{() => <Dashboard />}</BrowserOnly>
      </main>
    </Layout>
  );
}
