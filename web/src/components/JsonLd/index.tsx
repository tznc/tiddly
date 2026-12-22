import Head from "@docusaurus/Head";
import type { ReactNode } from "react";

/** Renders JSON-LD blocks into the page head. */
export default function JsonLd({ data }: { data: object[] }): ReactNode {
  return (
    <Head>
      {data.map((d) => (
        <script key={(d as { "@type": string })["@type"]} type="application/ld+json">
          {JSON.stringify(d)}
        </script>
      ))}
    </Head>
  );
}
