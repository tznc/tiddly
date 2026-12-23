export interface SearchDoc {
  title: string;
  description: string;
  path: string;
  body: string;
}

export function searchDocs(docs: SearchDoc[], query: string) {
  const words = [...new Set(query.toLowerCase().trim().split(/\s+/).filter(Boolean))];
  if (!words.length) return [];
  return docs
    .flatMap((doc) => {
      const title = doc.title.toLowerCase();
      const description = doc.description.toLowerCase();
      const body = doc.body.toLowerCase();
      let score = 0;
      let first = Infinity;
      for (const word of words) {
        const index = body.indexOf(word);
        if (title.includes(word)) score += 10;
        else if (description.includes(word)) score += 5;
        else if (index >= 0) score++;
        else return [];
        if (index >= 0) first = Math.min(index, first);
      }
      const start = Math.max(0, first - 55);
      const excerpt =
        !Number.isFinite(first) || score >= 5 * words.length
          ? doc.description
          : (start ? "…" : "") + doc.body.slice(start, start + 170) + (start + 170 < body.length ? "…" : "");
      return [{ ...doc, score, excerpt }];
    })
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
}
