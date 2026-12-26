import { handlePublish } from "./handler.ts";
// real adapter behaviour: a lookup that finds no row (or errors) returns null; URL built as s3Store does
const url = (key) => `https://r2.invalid/tiddly-pub/${key.split("/").map(encodeURIComponent).join("/")}`;
const db = { pendingVersion: async () => null };
const store = { signPut: async (key) => new URL(url(key)).pathname };
for (const wikiId of ["anything", "VICTIM-ID/20261226T000000-abcd1234", "../routes/victim"]) {
  const r = await handlePublish("free-stranger", { action: "sign", wikiId, version: null, paths: ["evil.html"] }, db, store);
  console.log(r.status, JSON.stringify(r.body));
}
