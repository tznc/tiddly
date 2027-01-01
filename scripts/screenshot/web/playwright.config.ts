import { defineConfig } from "@playwright/test";

// QA screenshots of the built site. Build it first (`npm run build` in web/); the config serves web/build/.
// QA_THEME=dark captures the dark theme; the default is light.
const colorScheme = process.env.QA_THEME === "dark" ? "dark" : "light";

export default defineConfig({
  testDir: ".",
  testMatch: /.*\.spec\.ts/,
  reporter: "list",
  use: { baseURL: "http://localhost:3003", colorScheme, deviceScaleFactor: 1, trace: "off" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    {
      name: "phone",
      // The wiki has no phone layout yet.
      testIgnore: [/docs-srs-pictures\.spec\.ts/, /try-storage\.spec\.ts/, /save-to-account\.spec\.ts/],
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
  ],
  webServer: {
    command: "npm run serve -- --port 3003 --no-open",
    cwd: "../../../web",
    url: "http://localhost:3003",
    reuseExistingServer: true,
  },
});
