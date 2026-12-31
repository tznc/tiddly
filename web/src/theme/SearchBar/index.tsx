import Link from "@docusaurus/Link";
import { useHistory } from "@docusaurus/router";
import { type ReactNode, useState } from "react";
import { Highlighted } from "@site/src/components/DocsSearch/Highlighted";
import { useDocsSearch } from "@site/src/components/DocsSearch/useDocsSearch";
import styles from "./styles.module.css";

const TOP = 6;

/** The navbar's docs search. Enter opens /search/ with every match. */
export default function SearchBar(): ReactNode {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const { results, status, load } = useDocsSearch(query);
  const history = useHistory();
  const all = `/search/?q=${encodeURIComponent(query.trim())}`;
  const close = () => setOpen(false);
  const message =
    status === "failed"
      ? "Could not load the search index."
      : status === "loading"
        ? "Searching…"
        : "No matching docs.";
  return (
    <search
      className={styles.search}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") close();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!query.trim()) return;
          close();
          history.push(all);
        }}
      >
        <input
          className={`navbar__search-input ${styles.input}`}
          type="search"
          aria-label="Search the docs"
          placeholder="Search"
          value={query}
          onFocus={() => {
            load();
            setOpen(true);
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
        />
      </form>
      {open && query.trim() ? (
        // Focusable, so a click on its padding or scrollbar does not close it.
        <div className={styles.panel} tabIndex={-1}>
          {results.length ? (
            <>
              <ul aria-label="Top matches">
                {results.slice(0, TOP).map((doc) => (
                  <li key={doc.path}>
                    <Link className={styles.match} to={doc.path} onClick={close}>
                      <span className={styles.title}>
                        <Highlighted text={doc.title} />
                      </span>
                      <span className={styles.excerpt}>
                        <Highlighted text={doc.excerpt} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              <Link className={styles.all} to={all} onClick={close}>
                See all results
              </Link>
            </>
          ) : (
            <p className={styles.message}>{message}</p>
          )}
        </div>
      ) : null}
    </search>
  );
}
