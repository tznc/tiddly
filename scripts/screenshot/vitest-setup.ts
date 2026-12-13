import { afterAll } from "vitest";
import { closeScreenshotBrowser } from "./capture";

afterAll(async () => {
  await closeScreenshotBrowser();
});
