import BrowserOnly from "@docusaurus/BrowserOnly";
import Head from "@docusaurus/Head";
import { lazy, type ReactNode, Suspense } from "react";
import { APP_SHELL_BASE, APP_SHELL_CSS } from "@site/src/lib/app-shell";

// The kit and react-live run only in the browser, never in the static build.
const Preview = lazy(() => import("./Preview"));

/** The page a KitPlayground frames: renders one UI kit example with the app's stylesheet. */
export default function KitPreview(): ReactNode {
  return (
    <>
      <Head>
        <title>UI kit preview</title>
        <meta name="robots" content="noindex" />
        <link rel="stylesheet" href={`${APP_SHELL_BASE}${APP_SHELL_CSS}`} />
      </Head>
      <BrowserOnly>
        {() => (
          <Suspense fallback={null}>
            <Preview />
          </Suspense>
        )}
      </BrowserOnly>
    </>
  );
}
