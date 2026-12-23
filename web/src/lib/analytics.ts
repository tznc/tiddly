/**
 * Options for the classic preset's gtag plugin (GA4). Runs at build time only. PR preview
 * builds leave analytics out, so only tiddly.app reports page views. The app pages' CSP
 * (app-shell.ts) does not allow Google's hosts, so they send none.
 */
export const gtagOptions = (env: Record<string, string | undefined>) =>
  env.GITHUB_EVENT_NAME === "pull_request" ? undefined : { trackingID: "G-12KE3PRT7P", anonymizeIP: true };
