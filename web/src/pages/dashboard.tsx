import BrowserOnly from "@docusaurus/BrowserOnly";
import Head from "@docusaurus/Head";
import Link from "@docusaurus/Link";
import Layout from "@theme/Layout";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type ReactNode, useEffect, useState } from "react";
import { SignIn, useSession } from "@site/src/components/SignIn";
import { useSupabase } from "@site/src/lib/supabase";
import { type SyncedWiki, loadWikis } from "@site/src/lib/wikis";
import account from "./account.module.css";
import styles from "./dashboard.module.css";

const ROLES = { owner: "Owner", editor: "Editor", viewer: "Viewer" } as const;
const day = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

const WikiRow = ({ wiki }: { wiki: SyncedWiki }): ReactNode => (
  <li className={styles.wiki}>
    <div className={styles.info}>
      <h2 className={styles.name}>{wiki.name}</h2>
      <p className={styles.meta}>
        {ROLES[wiki.role]}
        {wiki.role !== "owner" && wiki.owner ? ` · shared by ${wiki.owner}` : ""}
        {" · "}
        {wiki.lastChangeAt ? `last synced ${day(wiki.lastChangeAt)}` : "not synced yet"}
      </p>
    </div>
    <div className={styles.actions}>
      <a className="button button--primary" href={wiki.appUrl}>
        Open in app
      </a>
      {wiki.webUrl ? (
        <a className="button button--secondary" href={wiki.webUrl}>
          Open in web
        </a>
      ) : null}
    </div>
  </li>
);

const Dashboard = ({ client }: { client: SupabaseClient }): ReactNode => {
  const session = useSession(client);
  const [wikis, setWikis] = useState<SyncedWiki[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session) return;
    loadWikis(client).then(setWikis, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [client, session]);

  if (session === undefined) return null;
  if (!session) return <SignIn client={client} />;
  return (
    <>
      <p className={account.who}>
        <span>{session.user.email}</span>
        <Link to="/account/">Plan and billing</Link>
        <button type="button" className={account.link} onClick={() => void client.auth.signOut()}>
          Sign out
        </button>
      </p>
      {error ? <p className={account.error}>{error}</p> : null}
      {wikis && wikis.length === 0 ? (
        <section className={account.card}>
          <h2>No synced wikis yet</h2>
          <p>Open a wiki in the Tiddly app and turn on sync. It shows up here.</p>
          <Link className="button button--primary" to="/download/">
            Download Tiddly
          </Link>
        </section>
      ) : null}
      {wikis && wikis.length > 0 ? (
        <ul className={styles.list} aria-label="Synced wikis">
          {wikis.map((wiki) => (
            <WikiRow key={wiki.id} wiki={wiki} />
          ))}
        </ul>
      ) : null}
    </>
  );
};

const DashboardGate = (): ReactNode => {
  const client = useSupabase();
  if (!client) return <p>Accounts are not available on this build.</p>;
  return <Dashboard client={client} />;
};

export default function DashboardPage(): ReactNode {
  return (
    <Layout title="Dashboard" description="Your synced Tiddly wikis." noFooter>
      <Head>
        <meta name="robots" content="noindex" />
      </Head>
      <main className={account.page}>
        <h1 className={account.title}>Dashboard</h1>
        <BrowserOnly>{() => <DashboardGate />}</BrowserOnly>
      </main>
    </Layout>
  );
}
