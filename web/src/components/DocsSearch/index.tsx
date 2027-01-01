import Head from "@docusaurus/Head";
import Link from "@docusaurus/Link";
import { useLocation } from "@docusaurus/router";
import Layout from "@theme/Layout";
import { useEffect, useState } from "react";
import { Highlighted } from "./Highlighted";
import styles from "./styles.module.css";
import { useDocsSearch } from "./useDocsSearch";

export default function DocsSearch() {
  const { search } = useLocation();
  const [query, setQuery] = useState("");
  useEffect(() => setQuery(new URLSearchParams(search).get("q") ?? ""), [search]);
  const { results, status } = useDocsSearch(query);
  return (
    <Layout
      title="Search the documentation"
      description="Search TiddlyWiki guides, hosted service instructions and Tiddly plugin APIs."
    >
      <Head>
        <meta name="robots" content="noindex" />
      </Head>
      <main className={styles.page}>
        <h1>Search the documentation</h1>
        <label htmlFor="docs-query">Find a task, widget or field</label>
        <input
          id="docs-query"
          type="search"
          value={query}
          placeholder="Try calendar-start or recovery key"
          onChange={(event) => setQuery(event.target.value)}
        />
        <p role="status">
          {!query.trim()
            ? "Searches public documentation only. Your query stays in this browser."
            : status !== "ready"
              ? status === "failed"
                ? "Could not load the search index. Check your connection and try again."
                : "Searching…"
              : results.length
                ? `${results.length} matching ${results.length === 1 ? "page" : "pages"}`
                : "No results. Try fewer words or check the spelling of the symbol."}
        </p>
        {!query.trim() && (
          <p>
            Browse <Link to="/docs/advanced/">advanced guides</Link>, the{" "}
            <Link to="/docs/service/">hosted service</Link> or the <Link to="/docs/reference/plugins/">plugin API</Link>
            .
          </p>
        )}
        <ul aria-label="Search results">
          {results.map((doc) => (
            <li key={doc.path}>
              <Link to={doc.path}>
                <Highlighted text={doc.title} />
              </Link>
              <p>
                <Highlighted text={doc.excerpt} />
              </p>
            </li>
          ))}
        </ul>
      </main>
    </Layout>
  );
}
