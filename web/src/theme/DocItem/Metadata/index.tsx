import Head from "@docusaurus/Head";
import Metadata from "@theme-original/DocItem/Metadata";
import type { ReactNode } from "react";

// Docs are articles; the site-wide og:type is website.
export default function MetadataWrapper(): ReactNode {
  return (
    <>
      <Metadata />
      <Head>
        <meta property="og:type" content="article" />
      </Head>
    </>
  );
}
