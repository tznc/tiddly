import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addBrowserWiki } from "./browser-wikis";
import { showProblem, StartGate } from "./StartProblem";
import { openWikiLink } from "./wiki-link";

const ID = "6f1c2a8e-9b3d-4c5e-8f7a-1b2c3d4e5f60";
const rows = [{ wiki_id: ID, slug: "garden", owner_username: "ada" }];
const failure = (code: string) => ({ data: null, error: { code, message: "no" } });

const browser = (answer: unknown, kept: string[] = []) => {
  const client = {
    rpc: vi.fn(async () => answer as { data: unknown; error: unknown }),
    auth: {
      signInWithOAuth: vi.fn(async (_with: { options: { redirectTo: string } }) => ({
        data: { url: "https://accounts.google.test/" },
        error: null,
      })),
      exchangeCodeForSession: vi.fn(),
    },
  };
  const go = vi.fn();
  const storage = { get: async (key: string) => (kept.includes(key) ? "{}" : undefined) };
  const open = (search: string) => {
    let opened: string | undefined;
    void openWikiLink(search, client, { storage, go }).then((id) => (opened = id));
    return { id: () => opened };
  };
  return { client, go, open };
};

const heading = (name: string) => screen.findByRole("heading", { name });
const press = (name: string) => userEvent.setup().click(screen.getByRole("button", { name }));

beforeEach(() => {
  localStorage.clear();
  render(<StartGate>The app</StartGate>);
});

afterEach(() => {
  act(() => showProblem(null));
  cleanup();
  vi.restoreAllMocks();
});

describe("openWikiLink", () => {
  it("opens the wiki kept in this browser when the address names none", async () => {
    const { open, client } = browser(failure("42501"));
    const opened = open("?code=1");
    await vi.waitFor(() => expect(opened.id()).toBe("unsaved"));
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("opens an account wiki", async () => {
    const opened = browser({ data: rows, error: null }).open("?wiki=ada/garden");
    await vi.waitFor(() => expect(opened.id()).toBe(ID));
    expect(screen.getByText("The app")).toBeTruthy();
  });

  it("asks a signed-out visitor to sign in, and comes back to the wiki", async () => {
    const { open, client, go } = browser(failure("42501"));
    open("?wiki=ada/garden");
    await heading("Sign in to open ada/garden");
    expect(screen.getAllByRole("button")).toHaveLength(1);
    await press("Continue with Google");
    expect(client.auth.signInWithOAuth.mock.calls[0]![0].options.redirectTo).toBe(window.location.href);
    expect(go).toHaveBeenCalledWith("https://accounts.google.test/");
  });

  it("says when the account has no access, and leads to the wikis it has", async () => {
    const { open, go } = browser({ data: rows, error: null });
    open("?wiki=bob/thesis");
    await heading("This account cannot open bob/thesis");
    await press("See your wikis");
    expect(go).toHaveBeenCalledWith("/dashboard/");
  });

  it("does not show a wiki id", async () => {
    browser(failure("42501")).open(`?wiki=${ID}`);
    await heading("Sign in to open this wiki");
    expect(document.body.textContent).not.toContain(ID);
  });

  it("tries again when the account could not be reached", async () => {
    const { open, client } = browser(failure(""));
    const opened = open("?wiki=ada/garden");
    await heading("Tiddly cannot reach your account");
    client.rpc.mockResolvedValue({ data: rows, error: null });
    await press("Try again");
    await vi.waitFor(() => expect(opened.id()).toBe(ID));
    expect(screen.getByText("The app")).toBeTruthy();
  });

  it("says when the browser is offline", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    browser(failure("")).open("?wiki=ada/garden");
    await heading("You are offline");
  });

  it("opens a wiki this browser already keeps without the account", async () => {
    const byId = browser(failure(""), [`${ID}/files`]).open(`?wiki=${ID}`);
    await vi.waitFor(() => expect(byId.id()).toBe(ID));

    const online = browser({ data: rows, error: null }).open("?wiki=ada/garden");
    await vi.waitFor(() => expect(online.id()).toBe(ID));
    const offline = browser(failure(""), [`${ID}/files`]).open("?wiki=ada/garden");
    await vi.waitFor(() => expect(offline.id()).toBe(ID));
  });

  it("opens a wiki made in this browser, with notes or without", async () => {
    const { open, client } = browser(failure("42501"), [`local-${ID}/files`]);
    const kept = open(`?wiki=local-${ID.toUpperCase()}`);
    await vi.waitFor(() => expect(kept.id()).toBe(`local-${ID}`));

    const id = addBrowserWiki(localStorage, "Recipes");
    const listed = open(`?wiki=${id}`);
    await vi.waitFor(() => expect(listed.id()).toBe(id));
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("does not open a blank wiki for one that another browser made", async () => {
    vi.stubEnv("BASE_URL", "/somewhere/");
    const { open, client, go } = browser({ data: rows, error: null });
    const opened = open(`?wiki=local-${ID}`);
    await heading("This wiki is not in this browser");
    expect(opened.id()).toBeUndefined();
    expect(client.rpc).not.toHaveBeenCalled();
    await press("Open this browser's wiki");
    expect(go).toHaveBeenCalledWith("/somewhere/");
    vi.unstubAllEnvs();
  });

  it("does not open a blank wiki for an address that names no wiki", async () => {
    const { open, client } = browser({ data: rows, error: null });
    const opened = open("?wiki=nope");
    await heading("This wiki is not in this browser");
    expect(screen.getByRole("button", { name: "See your wikis" })).toBeTruthy();
    expect(opened.id()).toBeUndefined();
    expect(client.rpc).not.toHaveBeenCalled();
  });
});
