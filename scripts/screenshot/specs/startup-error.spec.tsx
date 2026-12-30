import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { it, vi } from "vitest";
import App from "../../../src/App";
import * as api from "../../../src/lib/api";
import { captureDocument } from "../capture";

const viewport = { width: 390, height: 844 };

it("captures a failed start on a phone, and a second try", async () => {
  vi.spyOn(api, "getSharedAppState")
    .mockRejectedValueOnce("Could not read the app database")
    .mockReturnValueOnce(new Promise(() => {}));
  render(<App />);
  const retry = await screen.findByRole("button", { name: "Try again" });
  await captureDocument(document, {
    name: "startup-error-01-failed",
    viewport,
    expectations: ["The card says why the app did not start.", "A Try again button is below the reason."],
  });

  await userEvent.click(retry);
  await screen.findByText("Preparing your workspace");
  await captureDocument(document, {
    name: "startup-error-02-retrying",
    viewport,
    expectations: ["The starting card replaces the error while the app tries again."],
  });
}, 60000);
