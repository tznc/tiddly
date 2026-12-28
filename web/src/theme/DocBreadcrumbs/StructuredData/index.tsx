import { useDoc } from "@docusaurus/plugin-content-docs/client";
import JsonLd from "@site/src/components/JsonLd";
import { breadcrumbList } from "@site/src/lib/structured-data";
import type { ReactNode } from "react";

// The theme's own list leaves out each category without a page and links to addresses that redirect.
export default function DocBreadcrumbsStructuredData(): ReactNode {
  const { metadata } = useDoc();
  return <JsonLd data={[breadcrumbList(metadata.permalink, metadata.title)]} />;
}
