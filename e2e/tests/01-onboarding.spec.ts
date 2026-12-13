import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { useApp } from "../harness.ts";

const app = useApp("onboarding");

test("a first launch shows the onboarding screen", async () => {
  await expect.poll(() => app.page.allInnerTexts("h1")).toContain("Open a wiki folder");
  await expect.poll(() => app.page.allInnerTexts("[aria-label='Recent wikis']")).toEqual([
    expect.stringContaining("No recent folders yet."),
  ]);
  await capture(app.page, "onboarding-01-first-launch", [
    "The onboarding card reads 'Open a wiki folder' with an 'Open Wiki…' button.",
    "The Recent Wikis column says there are no recent folders.",
  ]);
});
