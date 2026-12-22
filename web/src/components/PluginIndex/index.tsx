import Link from "@docusaurus/Link";
import { useState } from "react";
import { entries, packTitle, shared } from "./entries";
import styles from "./styles.module.css";

const groups = [
  { label: "Plugin reference", path: "plugins", rows: entries },
  { label: "Shared APIs and agent tools", path: "plugin-api", rows: shared },
];

export default function PluginIndex() {
  const [query, setQuery] = useState("");
  const term = query
    .trim()
    .toLowerCase()
    .replace(/^<\$|^\$(?!:)/, "")
    .replace(/\s*\/?>$/, "");
  const filtered = groups.map((group) => ({
    ...group,
    rows: group.rows.filter(([name, slug, sections]) =>
      [name, slug, group.path === "plugins" ? packTitle(slug) : "", ...Object.values(sections).flat()].some((value) =>
        value.toLowerCase().includes(term),
      ),
    ),
  }));
  const count = filtered.reduce((sum, group) => sum + group.rows.length, 0);

  return (
    <div className={styles.catalog}>
      <label htmlFor="plugin-query">Filter plugins and symbols</label>
      <input
        id="plugin-query"
        type="search"
        value={query}
        placeholder="Try action-settodo, Calendar or $:/tags/HomeWidget"
        onChange={(event) => setQuery(event.target.value)}
      />
      <div role="status" className={styles.count}>
        {count === 0
          ? "No matches. Try part of a name or clear the search."
          : count === 1
            ? "1 reference"
            : count + " references"}
      </div>
      {filtered.map(
        ({ label, path, rows }) =>
          rows.length > 0 && (
            <section key={path}>
              <h2>{label}</h2>
              <ul aria-label={label}>
                {rows.map(([name, slug, sections]) => {
                  const url = "/docs/reference/" + path + "/" + slug + "/";
                  return (
                    <li key={slug}>
                      <span>
                        <Link to={url}>{name}</Link>
                        {path === "plugins" && <small>{packTitle(slug)}</small>}
                      </span>
                      <div>
                        {Object.entries(sections).flatMap(([anchor, symbols]) =>
                          symbols.map((symbol) => (
                            <Link key={symbol} to={url + "#" + anchor}>
                              <code>{symbol}</code>
                            </Link>
                          )),
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ),
      )}
    </div>
  );
}
