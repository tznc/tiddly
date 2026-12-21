import type { Page } from "@playwright/test";

// Runs against a local Supabase stack: build with SUPABASE_URL and SUPABASE_ANON_KEY set to it,
// and pass QA_SUPABASE_SERVICE_KEY so the spec can create users and their plans.
const url = process.env.SUPABASE_URL;
const anon = process.env.SUPABASE_ANON_KEY;
const service = process.env.QA_SUPABASE_SERVICE_KEY;

const requireStack = () => {
  if (!url || !anon || !service) {
    throw new Error("Needs a local Supabase stack: set SUPABASE_URL, SUPABASE_ANON_KEY and QA_SUPABASE_SERVICE_KEY.");
  }
  return service;
};

export const admin = (path: string, init: RequestInit = {}) => {
  const key = requireStack();
  return fetch(`${url}${path}`, {
    ...init,
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      ...init.headers,
    },
  }).then(async (res) => {
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  });
};

/** A new user with a session in the page's storage, so account pages open signed in. */
export const signIn = async (page: Page) => {
  const email = `qa-${crypto.randomUUID()}@test.local`;
  const password = crypto.randomUUID();
  const user = await admin("/auth/v1/admin/users", {
    method: "POST",
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  await signInAs(page, email, password);
  return user.id as string;
};

/** A session for an existing user in the page's storage, e.g. a second device. */
export const signInAs = async (page: Page, email: string, password: string) => {
  const session = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: anon!, "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  }).then((res) => res.json());
  const key = `sb-${new URL(url!).hostname.split(".")[0]}-auth-token`;
  await page.addInitScript(([k, v]) => localStorage.setItem(k!, v!), [key, JSON.stringify(session)] as const);
};
