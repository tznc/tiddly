import BrowserOnly from "@docusaurus/BrowserOnly";
import Head from "@docusaurus/Head";
import Link from "@docusaurus/Link";
import Layout from "@theme/Layout";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import {
  type AiSummary,
  checkoutReturn,
  loadAiSummary,
  openBillingPortal,
  saveSpendLimit,
} from "@site/src/lib/account";
import { SignIn, useSession } from "@site/src/components/SignIn";
import { useSupabase } from "@site/src/lib/supabase";
import styles from "./account.module.css";

const PLAN_NAMES = { free: "Free", sync: "Sync", pro: "Pro" } as const;
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const day = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const PlanCard = ({ client, summary }: { client: SupabaseClient; summary: AiSummary }): ReactNode => {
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
      {summary.plan === "free" ? (
        <>
          <p>Sync and hosted AI need the Sync or Pro plan.</p>
          <Link className="button button--primary" to="/pricing/">
            See plans
          </Link>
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

const AiCard = ({
  client,
  summary,
  onSaved,
}: {
  client: SupabaseClient;
  summary: AiSummary;
  onSaved: () => void;
}): ReactNode => {
  const [limit, setLimit] = useState("");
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
      setLimit("");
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
        {summary.resetsAt ? ` · resets ${day(summary.resetsAt)}` : ""}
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
        <button type="submit" className="button button--primary">
          Save
        </button>
      </form>
      <p className={styles.hint}>
        Prices are before tax. Calls stop at the limit until the next billing date. Set 0 to turn hosted AI off, or
        leave the field empty to go back to the $10 default.
      </p>
      {saved ? <p className={styles.hint}>Saved.</p> : null}
      {error ? <p className={styles.error}>{error}</p> : null}
    </section>
  );
};

const TABS = [
  ["profile", "Profile"],
  ["billing", "Plan and billing"],
  ["ai", "Hosted AI"],
] as const;
type Tab = (typeof TABS)[number][0];
const tabFromHash = (hash: string): Tab => TABS.find(([id]) => `#${id}` === hash)?.[0] ?? "billing";

const Account = ({ client }: { client: SupabaseClient }): ReactNode => {
  const session = useSession(client);
  // The tab lives in the hash, so /account/#ai links straight to it.
  const [tab, setTab] = useState<Tab>(() => tabFromHash(window.location.hash));
  const select = (next: Tab) => {
    setTab(next);
    window.history.replaceState(null, "", `#${next}`);
  };
  const [summary, setSummary] = useState<AiSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const returned = checkoutReturn(window.location.search);

  const reload = useCallback(() => {
    loadAiSummary(client).then(setSummary, (e: unknown) => setError(message(e)));
  }, [client]);

  useEffect(() => {
    if (!session) return;
    reload();
    // The plan changes once the Stripe webhook lands, a few seconds after Checkout.
    if (returned !== "success") return;
    const timer = window.setTimeout(reload, 4000);
    return () => window.clearTimeout(timer);
  }, [session, reload, returned]);

  if (session === undefined) return null;
  if (!session) return <SignIn client={client} />;
  const panels: Record<Tab, ReactNode> = {
    profile: (
      <section className={styles.card}>
        <h2>Profile</h2>
        <p>Signed in as {session.user.email}.</p>
        <button type="button" className="button button--secondary" onClick={() => void client.auth.signOut()}>
          Sign out
        </button>
      </section>
    ),
    billing: summary ? <PlanCard client={client} summary={summary} /> : null,
    ai: !summary ? null : summary.plan === "free" ? (
      <section className={styles.card}>
        <h2>Hosted AI</h2>
        <p>Hosted AI needs the Sync or Pro plan. Your own API keys work on any plan.</p>
        <Link className="button button--primary" to="/pricing/">
          See plans
        </Link>
      </section>
    ) : (
      <AiCard client={client} summary={summary} onSaved={reload} />
    ),
  };
  return (
    <div className={styles.settings}>
      <div className={styles.tabs} role="tablist" aria-label="Account settings" aria-orientation="vertical">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            id={`tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            className={tab === id ? `${styles.tab} ${styles.tabActive}` : styles.tab}
            onClick={() => select(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className={styles.panel} id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {returned === "success" ? (
          <p className={styles.notice}>Thanks. Your plan updates here in a few seconds.</p>
        ) : null}
        {error ? <p className={styles.error}>{error}</p> : null}
        {panels[tab]}
      </div>
    </div>
  );
};

const AccountGate = (): ReactNode => {
  const client = useSupabase();
  if (!client) return <p>Accounts are not available on this build.</p>;
  return <Account client={client} />;
};

export default function AccountPage(): ReactNode {
  return (
    <Layout title="Account" description="Your Tiddly plan, billing and hosted AI spend." noFooter>
      <Head>
        <meta name="robots" content="noindex" />
      </Head>
      <main className={`${styles.page} ${styles.pageWide}`}>
        <h1 className={styles.title}>Account</h1>
        <BrowserOnly>{() => <AccountGate />}</BrowserOnly>
      </main>
    </Layout>
  );
}
