import { defineConfig } from "@playwright/test";

// QA screenshots of the built site. Build first (`npm run build`); the config serves build/.
// QA_THEME=dark captures the dark theme; the default is light.
const colorScheme = process.env.QA_THEME === "dark" ? "dark" : "light";

export default defineConfig({
  testDir: "qa",
  testMatch: /.*\.spec\.ts/,
  reporter: "list",
  use: { baseURL: "http://localhost:3003", colorScheme, deviceScaleFactor: 1, trace: "off" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "phone", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
  webServer: {
    command: "npm run serve -- --port 3003 --no-open",
    url: "http://localhost:3003",
    reuseExistingServer: true,
  },
});
