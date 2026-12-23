import BrowserOnly from "@docusaurus/BrowserOnly";
import Head from "@docusaurus/Head";
import { lazy, type ReactNode, Suspense } from "react";
import { APP_SHELL_BASE, APP_SHELL_CSS } from "@site/src/lib/app-shell";
import styles from "./styles.module.css";

// The web app (../src/web/entry.tsx). It touches the browser as it loads, so
// it loads only in the browser, never during the static build.
const App = lazy(() => import("@tiddly/app"));

const Loading = (): ReactNode => <div className={styles.loading}>Loading Tiddly…</div>;

/** Mounts the web app on the app routes (plugins/app-shell.ts). */
export default function AppShell(): ReactNode {
  return (
    <>
      <Head>
        <title>Tiddly</title>
        <meta name="robots" content="noindex" />
        <link rel="stylesheet" href={`${APP_SHELL_BASE}${APP_SHELL_CSS}`} />
      </Head>
      <BrowserOnly fallback={<Loading />}>
        {() => (
          <Suspense fallback={<Loading />}>
            <App />
          </Suspense>
        )}
      </BrowserOnly>
    </>
  );
}
