import BrowserOnly from "@docusaurus/BrowserOnly";
import Link from "@docusaurus/Link";
import Layout from "@theme/Layout";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { type ReactNode, useEffect, useState } from "react";
import { type Interval, type Plan, loadAiSummary, startCheckout } from "@site/src/lib/account";
import { PLANS, type PlanInfo, checkoutIntent, intentSearch, priceLabel } from "@site/src/lib/pricing";
import { useSupabase } from "@site/src/lib/supabase";
import styles from "./pricing.module.css";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Account {
  client: SupabaseClient | null;
  session: Session | null;
  plan: Plan | null;
}

/** The signed-in visitor and their plan, once known. */
const useAccount = (): Account => {
  const client = useSupabase();
  const [session, setSession] = useState<Session | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  useEffect(() => {
    if (!client) return;
    void client.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = client.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, [client]);
  useEffect(() => {
    if (client && session)
      loadAiSummary(client).then(
        (s) => setPlan(s.plan),
        () => setPlan(null),
      );
  }, [client, session]);
  return { client, session, plan };
};

const Choose = ({ plan, interval, account }: { plan: PlanInfo; interval: Interval; account: Account }): ReactNode => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (plan.id === "free") {
    return (
      <Link className="button button--secondary" to="/download/">
        Download
      </Link>
    );
  }
  if (account.plan === "sync" || account.plan === "pro") {
    const label = account.plan === plan.id ? "Your plan" : "Change plan";
    return (
      <Link className="button button--secondary" to="/account/">
        {label}
      </Link>
    );
  }
  const choose = async () => {
    const { client, session } = account;
    if (!client) return setError("Accounts are not available on this build.");
    setBusy(true);
    setError(null);
    try {
      if (!session) {
        const redirectTo = `${window.location.origin}/pricing/${intentSearch(plan.id as "sync" | "pro", interval)}`;
        const { error: failed } = await client.auth.signInWithOAuth({ provider: "google", options: { redirectTo } });
        if (failed) throw failed;
        return;
      }
      window.location.assign(await startCheckout(client, plan.id as "sync" | "pro", interval));
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="button button--primary" disabled={busy} onClick={() => void choose()}>
        Choose {plan.name}
      </button>
      {error ? <p className={styles.error}>{error}</p> : null}
    </>
  );
};

/** The plan cards. The server renders them with placeholder actions, so prices are in the HTML. */
const PlanCards = ({ interval, action }: { interval: Interval; action: (plan: PlanInfo) => ReactNode }): ReactNode => (
  <ul className={styles.plans}>
    {PLANS.map((plan) => (
      <li key={plan.id} className={styles.plan}>
        <h2>{plan.name}</h2>
        <p>{plan.summary}</p>
        <p className={styles.price}>{priceLabel(plan.id, interval)}</p>
        <ul>
          {plan.features.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
        {action(plan)}
      </li>
    ))}
  </ul>
);

/** Before the account is known: the same buttons, inert. */
const staticAction = (plan: PlanInfo): ReactNode =>
  plan.id === "free" ? (
    <Link className="button button--secondary" to="/download/">
      Download
    </Link>
  ) : (
    <button type="button" className="button button--primary" disabled>
      Choose {plan.name}
    </button>
  );

const Plans = ({ interval }: { interval: Interval }): ReactNode => {
  const account = useAccount();
  const [error, setError] = useState<string | null>(null);
  // Back from sign-in with a chosen plan: go straight on to Checkout.
  useEffect(() => {
    const intent = checkoutIntent(window.location.search);
    if (!intent || !account.client || !account.session || account.plan !== "free") return;
    startCheckout(account.client, intent.plan, intent.interval).then(
      (url) => window.location.assign(url),
      (e: unknown) => setError(message(e)),
    );
  }, [account]);
  return (
    <>
      {error ? <p className={styles.error}>{error}</p> : null}
      <PlanCards interval={interval} action={(plan) => <Choose plan={plan} interval={interval} account={account} />} />
    </>
  );
};

export default function PricingPage(): ReactNode {
  const [interval, setInterval] = useState<Interval>("month");
  return (
    <Layout title="Pricing" description="Tiddly Free, Sync and Pro plans, and hosted AI prices.">
      <main className={styles.page}>
        <h1 className={styles.title}>Pricing</h1>
        <p className={styles.lead}>The app is free. Sync and Pro add instant sync, publishing and hosted AI.</p>
        <div className={styles.toggle} role="group" aria-label="Billing interval">
          <button type="button" aria-pressed={interval === "month"} onClick={() => setInterval("month")}>
            Monthly
          </button>
          <button type="button" aria-pressed={interval === "year"} onClick={() => setInterval("year")}>
            Yearly
          </button>
        </div>
        <BrowserOnly fallback={<PlanCards interval={interval} action={staticAction} />}>
          {() => <Plans interval={interval} />}
        </BrowserOnly>
        <p className={styles.note}>
          Prices are in USD before tax. Hosted AI is billed monthly per token at the provider's price plus 10%, up to a
          $10 monthly limit you can change in the <Link to="/account/">account settings</Link>. See the{" "}
          <Link to="/docs/service/ai/">model prices</Link>.
        </p>
      </main>
    </Layout>
  );
}
