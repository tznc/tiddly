import Head from "@docusaurus/Head";
import { useDoc } from "@docusaurus/plugin-content-docs/client";
import JsonLd from "@site/src/components/JsonLd";
import { markdownPath } from "@site/src/lib/markdown-path";
import { techArticle } from "@site/src/lib/structured-data";
import Metadata from "@theme-original/DocItem/Metadata";
import type { ReactNode } from "react";

// Docs are articles; the site-wide og:type is website. Each has a Markdown copy (src/lib/markdown-pages.ts).
export default function MetadataWrapper(): ReactNode {
  const { metadata } = useDoc();
  return (
    <>
      <Metadata />
      <JsonLd data={[techArticle(metadata)]} />
      <Head>
        <meta property="og:type" content="article" />
        <link rel="alternate" type="text/markdown" href={markdownPath(metadata.permalink)} />
      </Head>
    </>
  );
}
