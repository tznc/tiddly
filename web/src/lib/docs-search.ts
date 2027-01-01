import type { Database, SqlJsStatic } from "sql.js";

// The docs index: an FTS4 table that the site build writes (docs-search-plugin.ts) and
// the browser queries with sql.js, whose SQLite has no FTS5. Runs in Node.js too.

export interface SearchDoc {
  title: string;
  description: string;
  path: string;
  body: string;
}

/** The URLs of the index and of the WebAssembly that reads it. */
export type DocsSearchFiles = { db: string; wasm: string };

/** `title` and `excerpt` mark their hits; read them with `highlights`. */
export type SearchResult = { path: string; title: string; excerpt: string };

export const buildSearchDb = (SQL: SqlJsStatic, docs: readonly SearchDoc[]): Uint8Array => {
  const db = new SQL.Database();
  db.run("CREATE VIRTUAL TABLE docs USING fts4(title, description, body, path, notindexed=path)");
  for (const { title, description, body, path } of docs) {
    db.run("INSERT INTO docs VALUES (?, ?, ?, ?)", [title, description, body, path]);
  }
  db.run("INSERT INTO docs(docs) VALUES ('optimize')");
  db.run("VACUUM");
  const file = db.export();
  db.close();
  return file;
};

/** Each word becomes a quoted phrase of prefixes, split where SQLite's tokenizer splits it. */
export const matchQuery = (query: string): string =>
  query
    .split(/\s+/)
    .map((word) => word.match(/[a-z0-9\u0080-\uffff]+/gi))
    .filter((tokens) => tokens !== null)
    .map((tokens) => `"${tokens.map((token) => `${token}*`).join(" ")}"`)
    .join(" ");

// title, description, body, path
const WEIGHTS = [10, 5, 1, 0];

/**
 * FTS4 has no bm25. matchinfo 'pcx' holds the phrase and column counts, then for each
 * phrase and column: hits in this row, hits in all rows, rows with a hit.
 */
const score = (info: Uint8Array): number => {
  const [phrases = 0, columns = 0, ...hits] = new Uint32Array(info.slice().buffer);
  let total = 0;
  for (let i = 0; i < phrases * columns; i++) {
    const [here = 0, everywhere = 0] = hits.slice(3 * i);
    if (everywhere) total += ((WEIGHTS[i % columns] ?? 0) * here) / everywhere;
  }
  return total;
};

export const searchDocs = (db: Database, query: string): SearchResult[] => {
  const match = matchQuery(query);
  if (!match) return [];
  const [table] = db.exec(
    `SELECT path, snippet(docs, char(2), char(3), '…', 0, 32), snippet(docs, char(2), char(3), '…', 2, 24),
            matchinfo(docs, 'pcx')
     FROM docs WHERE docs MATCH ?`,
    [match],
  );
  return (table?.values ?? [])
    .map(([path, title, excerpt, info]) => ({
      result: { path, title, excerpt } as SearchResult,
      rank: score(info as Uint8Array),
    }))
    .sort((a, b) => b.rank - a.rank)
    .map(({ result }) => result);
};

/** Splits a title or excerpt at its marks. */
export const highlights = (text: string): { text: string; hit: boolean }[] =>
  text
    .replaceAll("\u0003", "\u0002")
    .split("\u0002")
    .map((part, i) => ({ text: part, hit: i % 2 === 1 }))
    .filter((part) => part.text !== "");
