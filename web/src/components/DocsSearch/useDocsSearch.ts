import { usePluginData } from "@docusaurus/useGlobalData";
import type { Database } from "sql.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type DocsSearchFiles, type SearchResult, searchDocs } from "../../lib/docs-search";

const fetchOk = async (url: string): Promise<ArrayBuffer> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.arrayBuffer();
};

let opened: Promise<Database> | undefined;

/** One database for the whole visit. A failed load is tried again on the next call. */
const openDb = (files: DocsSearchFiles): Promise<Database> => {
  opened ??= (async () => {
    const [{ default: initSqlJs }, data] = await Promise.all([import("sql.js"), fetchOk(files.db)]);
    const SQL = await initSqlJs({ locateFile: () => files.wasm });
    return new SQL.Database(new Uint8Array(data));
  })().catch((error: unknown) => {
    opened = undefined;
    throw error;
  });
  return opened;
};

/** Matches `query` against the docs index, which loads on the first query or on `load()`. */
export const useDocsSearch = (
  query: string,
): { results: SearchResult[]; status: "loading" | "ready" | "failed"; load: () => void } => {
  const files = usePluginData("tiddly-docs-search") as DocsSearchFiles;
  const [db, setDb] = useState<Database | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    openDb(files).then(setDb, () => setFailed(true));
  }, [files]);
  useEffect(() => {
    if (query.trim() && !db) load();
  }, [query, db, load]);
  const results = useMemo(() => (db ? searchDocs(db, query) : []), [db, query]);
  return { results, status: db ? "ready" : failed ? "failed" : "loading", load };
};
