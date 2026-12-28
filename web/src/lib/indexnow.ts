/**
 * IndexNow (indexnow.org) tells Bing and other engines which pages a deploy changed.
 * scripts/indexnow.mts sends the list. The key is public: engines read it from
 * static/<key>.txt to check that the site sent the request.
 */

import type { DocRoute } from "./markdown-pages.ts";
import { pageUrl, SITE_URL } from "./structured-data.ts";

export const INDEXNOW_KEY = "bcda516d8bd53fa4635ba0c263c90abf";

/** The sitemap's pages that render `files`, which are paths below web/. */
export const changedUrls = (files: readonly string[], docs: readonly DocRoute[], sitemap: string): string[] => {
  const listed = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url));
  const permalinks = new Map(docs.map((doc) => [doc.source.replace(/^@site\//, ""), doc.permalink]));
  return files
    .flatMap((file) => {
      const page = file.match(/^src\/pages\/(.+)\.tsx$/)?.[1];
      const permalink = page ? `/${page === "index" ? "" : page}` : permalinks.get(file);
      return permalink ? [pageUrl(permalink)] : [];
    })
    .filter((url) => listed.has(url));
};

export const submission = (urlList: string[]) => ({
  host: new URL(SITE_URL).host,
  key: INDEXNOW_KEY,
  keyLocation: `${SITE_URL}/${INDEXNOW_KEY}.txt`,
  urlList,
});
