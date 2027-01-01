import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PluginReviewDialog from "../src/PluginReviewDialog";
import { PluginScanStatus } from "../src/PluginScan";
import { resetTauriMocks, setCommandHandler } from "./setup";

const TITLE = "$:/plugins/user/demo";
const pack = (code: string) => ({
  title: TITLE,
  name: "Demo",
  "plugin-type": "plugin",
  text: JSON.stringify({
    tiddlers: { [`${TITLE}/a.js`]: { type: "application/javascript", "module-type": "library", text: code } },
  }),
});

const review = (code: string) => ({ fields: pack(code), hash: code });

describe("PluginReviewDialog", () => {
  const approved = vi.fn();
  const open = (code: string) => {
    setCommandHandler("plugin_review", () => review(code));
    render(<PluginReviewDialog title={TITLE} onClose={() => {}} onApproved={approved} />);
    return screen.findByRole("alertdialog", { name: "Review Demo" });
  };
  const button = () => screen.getByRole<HTMLButtonElement>("button", { name: "Approve and reload" });
  const trust = () => screen.queryByRole("checkbox", { name: "I understand and trust this plugin" });

  beforeEach(() => {
    setCommandHandler("approve_plugin", () => null);
  });
  afterEach(() => {
    cleanup();
    approved.mockClear();
    resetTauriMocks();
  });

  it("checks first, then says when it found no warning signs", async () => {
    await open("exports.a = 1");
    expect(screen.getByText("Checking this plugin")).toBeTruthy();
    expect(button().disabled).toBe(true);
    expect(await screen.findByText("No warning signs found")).toBeTruthy();
    expect(screen.getByText(/can miss things/)).toBeTruthy();
    expect(trust()).toBeNull();
    await userEvent.click(button());
    await waitFor(() => expect(approved).toHaveBeenCalledOnce());
  });

  it("lists what an ordinary plugin can do, with the place in the code", async () => {
    const dialog = await open('const api = "https://api.example.com";\nfetch(api)');
    expect(await screen.findByText("Can do these things:")).toBeTruthy();
    expect(within(dialog).getByText("Connect to the internet (api.example.com)")).toBeTruthy();
    expect(within(dialog).getByText(/a\.js, line 2/)).toBeTruthy();
    expect(trust()).toBeNull();
    expect(button().disabled).toBe(false);
  });

  it("asks the person to confirm a plugin with warning signs", async () => {
    await open("eval(x); fetch(y)");
    expect(await screen.findByText("Warning signs found")).toBeTruthy();
    expect(button().disabled).toBe(true);
    await userEvent.click(trust()!);
    expect(button().disabled).toBe(false);
  });

  it("asks the same when the plugin could not be checked", async () => {
    await open("function (");
    expect(await screen.findByText("This plugin could not be checked")).toBeTruthy();
    expect(screen.getByText("Reason: not valid JavaScript.")).toBeTruthy();
    expect(button().disabled).toBe(true);
    expect(trust()).toBeTruthy();
  });

  it("checks again when the plugin changed after the check", async () => {
    await open("exports.a = 2");
    await screen.findByText("No warning signs found");
    setCommandHandler("plugin_review", () => review("eval(x)"));
    setCommandHandler("approve_plugin", () => Promise.reject(new Error("changed after it was reviewed")));
    await userEvent.click(button());
    expect(await screen.findByText("Warning signs found")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/changed/);
    expect(approved).not.toHaveBeenCalled();
  });

  it("stays quietly on the review when you say no in the app's own dialog", async () => {
    await open("exports.a = 3");
    await screen.findByText("No warning signs found");
    const decline = vi.fn(() => Promise.reject("declined: you did not confirm"));
    setCommandHandler("approve_plugin", decline);
    await userEvent.click(button());
    await waitFor(() => expect(decline).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(button().disabled).toBe(false);
    expect(approved).not.toHaveBeenCalled();
  });

  it("does not keep checking a listed plugin that cannot be read", async () => {
    setCommandHandler("tw_get_tiddler", () => Promise.reject(new Error("gone")));
    render(<PluginScanStatus title={TITLE} />);
    expect(await screen.findByText("This plugin could not be checked")).toBeTruthy();
  });
});
