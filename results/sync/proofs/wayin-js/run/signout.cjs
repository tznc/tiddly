const http = require("http");
const { createClient } = require("/home/user/tiddly/node_modules/@supabase/supabase-js");
(async () => {
  const seen = [];
  const s = http.createServer((req, res) => { seen.push(req.method + " " + req.url); res.statusCode = 503; res.end("{}"); });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) };
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  mem.set("k", JSON.stringify({ access_token: `${b64({ alg: "HS256" })}.${b64({ sub: "u", exp })}.sig`, refresh_token: "fake", expires_at: exp, expires_in: 3600, token_type: "bearer", user: { id: "u" } }));
  const client = createClient(`http://127.0.0.1:${s.address().port}`, "anon", { auth: { storage, storageKey: "k", autoRefreshToken: false } });
  const { error } = await client.auth.signOut();
  console.log("request:", seen, "error:", error && error.status, "session still stored:", mem.has("k"));
  s.close(); process.exit(0);
})();
