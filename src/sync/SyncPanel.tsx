import { Fragment, useEffect, useState, type FormEvent, type ReactNode } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../components/alert-dialog";
import { Button } from "../components/button";
import { Input } from "../components/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "../components/sheet";
import type { CollabMyInvite, LinkedDevice, SyncStatus } from "../lib/api";
import type { SyncDriverState } from "./driver";

export interface SyncPanelActions {
  signInWithGoogle: () => Promise<void>;
  /** Creates keys and resolves to the recovery key, shown once. */
  setupKeys: () => Promise<string>;
  /** Restores keys with the recovery key. */
  restoreKeys: (recoveryKey: string) => Promise<void>;
  /** New device: asks to be linked; resolves to the code to show. */
  requestLink: () => Promise<string>;
  /** New device: resolves to true once a linked device approved it. */
  finishLink: () => Promise<boolean>;
  /** Linked device: approves the new device showing this code. */
  approveLink: (code: string) => Promise<void>;
  /** This account's linked devices, the recovery key included. */
  listDevices: () => Promise<LinkedDevice[]>;
  /** Unlinks a device and rotates the keys of every wiki it could read. */
  unlinkDevice: (id: string) => Promise<void>;
  /** Invites to other people's wikis, addressed to this account. */
  listInvites: () => Promise<CollabMyInvite[]>;
  /** Accepts an invite; the owner then adds this account. */
  acceptInvite: (id: string) => Promise<void>;
  /** The safety number with another account, and whether it changed. Trusts nothing. */
  safetyNumber: (userId: string) => Promise<[string, boolean]>;
  enable: () => Promise<void>;
  /** Wikis this account already syncs, oldest first. */
  listWikis: () => Promise<RemoteWiki[]>;
  /** Links the open wiki to an existing synced wiki. */
  join: (wikiId: string) => Promise<void>;
  syncNow: () => void;
  /** Opens tiddly.app: plans are bought on /pricing/ and managed on /account/; /dashboard/ lists the account's wikis. */
  openWeb: (page: "pricing" | "account" | "dashboard") => Promise<void>;
  signOut: () => Promise<void>;
}

export interface RemoteWiki {
  id: string;
  createdAt: string;
}

/** The web app's open wiki: `accountWikiId` is null for a wiki kept only in this browser. */
export type WebWiki = { accountWikiId: string | null };

/** The panel's heading while the open wiki is not linked: it repeats the button that opened the panel. */
const heading = (web: WebWiki | undefined, linked: boolean) => {
  if (!web || linked) return { title: "Sync", text: "End-to-end encrypted sync across your devices." };
  return web.accountWikiId
    ? { title: "Connect to account", text: "Opens this wiki here, from your account." }
    : {
        title: "Save to account",
        text: "Keeps this wiki safe if you lose this browser, and opens it on your other devices.",
      };
};

/** Sync setup and status for the open wiki: sign in, keys, enable, status. */
export const SyncPanel = ({
  open,
  onOpenChange,
  state,
  actions,
  web,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: SyncDriverState;
  actions: SyncPanelActions;
  /** Set in the web app only. */
  web?: WebWiki;
}) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Set right after key setup; shown until the user confirms saving it. */
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);

  /** Runs an action, showing its error in the panel. */
  const run = async (action: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      // The user said no in the app's own dialog.
      if (!message.startsWith("declined:")) setError(message);
    } finally {
      setBusy(false);
    }
  };

  const status = state.status;
  const { title, text } = heading(web, !!status?.linkedWikiId);
  let body: ReactNode;
  if (recoveryKey) {
    body = <SaveRecoveryKey recoveryKey={recoveryKey} onSaved={() => setRecoveryKey(null)} />;
  } else if (!status || !status.signedIn) {
    body = <SignIn busy={busy} run={run} actions={actions} web={web} />;
  } else if (!status.keysReady) {
    body = <Keys busy={busy} run={run} actions={actions} onCreated={setRecoveryKey} />;
  } else if (state.lastError === "payment_required") {
    body = (
      <Step
        title="Sync needs a subscription"
        text="Subscribe to sync this wiki across your devices. Your notes stay on this device either way."
      >
        <Button disabled={busy} onClick={() => run(() => actions.openWeb("pricing"))}>
          Subscribe
        </Button>
      </Step>
    );
  } else if (state.lastError === "wiki_limit" || state.lastError === "quota_exceeded") {
    body = (
      <Step
        title={state.lastError === "wiki_limit" ? "The free plan syncs 2 wikis" : "Free sync storage is full"}
        text={
          state.lastError === "wiki_limit"
            ? "Upgrade to sync more wikis. This wiki stays on this device either way."
            : "Your synced wikis use the free plan's 10 MB. Upgrade to keep syncing; changes wait on this device."
        }
      >
        <Button disabled={busy} onClick={() => run(() => actions.openWeb("pricing"))}>
          Upgrade
        </Button>
      </Step>
    );
  } else if (state.lastError === "rate_limited" && status.linkedWikiId) {
    body = (
      <Step title="Waiting for the next free sync" text={freeRoundText(status)}>
        <Button disabled={busy} onClick={() => run(() => actions.openWeb("pricing"))}>
          Upgrade for instant sync
        </Button>
      </Step>
    );
  } else if (!status.linkedWikiId && web) {
    body = <LinkOnWeb busy={busy} run={run} actions={actions} web={web} />;
  } else if (!status.linkedWikiId) {
    body = <Link busy={busy} run={run} actions={actions} />;
  } else {
    body = (
      <Step title={statusTitle(state)} text={statusText(state)}>
        <Button disabled={state.syncing} onClick={actions.syncNow}>
          Sync now
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => run(() => actions.openWeb("account"))}>
          Manage billing
        </Button>
      </Step>
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{text}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 max-sm:[&_button]:min-h-11">
          {body}
          {/* The web core has no invite commands yet. */}
          {!web && status?.keysReady && !recoveryKey && <Invites busy={busy} run={run} actions={actions} />}
          {status?.keysReady && !recoveryKey && <Devices busy={busy} run={run} actions={actions} />}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </div>
        {status?.signedIn && (
          <SheetFooter className="max-sm:[&_button]:min-h-11">
            <Button variant="ghost" disabled={busy} onClick={() => run(actions.signOut)}>
              Sign out
            </Button>
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
};

type StepProps = { busy: boolean; run: (action: () => Promise<void>) => Promise<void>; actions: SyncPanelActions };

const SignIn = ({ busy, run, actions, web }: StepProps & { web?: WebWiki }) => {
  const [started, setStarted] = useState(false);
  const goal = web ? `${web.accountWikiId ? "open" : "save"} this wiki` : "sync";
  const start = () =>
    run(async () => {
      await actions.signInWithGoogle();
      setStarted(true);
    });
  return (
    <Step
      title="Sign in"
      text={
        started
          ? "Finish signing in in your browser, then come back here."
          : `Sign in with your Google account to ${goal}.`
      }
    >
      <Button disabled={busy} onClick={start}>
        Continue with Google
      </Button>
    </Step>
  );
};

const created = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

/** Links the open wiki: follow a wiki this account already syncs, or upload this one. */
const Link = ({ busy, run, actions }: StepProps) => {
  const [wikis, setWikis] = useState<RemoteWiki[] | null>(null);
  useEffect(() => {
    let live = true;
    actions.listWikis().then(
      (found) => live && setWikis(found),
      () => live && setWikis([]),
    );
    return () => {
      live = false;
    };
    // Load once per visit to this step; the host rebuilds `actions` on every render.
  }, []);

  if (wikis === null) return <Step title="Sync this wiki" text="Looking for wikis you already sync…" />;
  if (wikis.length === 0) {
    return (
      <Step
        title="Sync this wiki"
        text="Uploads this wiki, encrypted on this device. Only you and people you share it with can read it."
      >
        <Button disabled={busy} onClick={() => run(actions.enable)}>
          Turn on sync for this wiki
        </Button>
      </Step>
    );
  }
  return (
    <Step
      title="Sync this wiki"
      text="You already sync these wikis. Pick one to bring it to this folder, or upload this wiki as a new one."
    >
      <div className="flex w-full flex-col gap-2">
        {wikis.map((wiki) => (
          <Button key={wiki.id} variant="outline" disabled={busy} onClick={() => run(() => actions.join(wiki.id))}>
            Synced wiki created {created.format(new Date(wiki.createdAt))}
          </Button>
        ))}
        <Button variant="ghost" disabled={busy} onClick={() => run(actions.enable)}>
          Upload as a new synced wiki
        </Button>
      </div>
    </Step>
  );
};

/** Web: the open wiki is saved as a new wiki, or connected to the account wiki at this address. It is never linked to
 * another account wiki, which would leave its notes in this browser only; those open at their own address. */
const LinkOnWeb = ({ busy, run, actions, web }: StepProps & { web: WebWiki }) => {
  const [hasWikis, setHasWikis] = useState(false);
  /** Not `busy`: that is also true while the panel loads the devices. */
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let live = true;
    actions.listWikis().then(
      (found) => live && setHasWikis(found.length > 0),
      () => {},
    );
    return () => {
      live = false;
    };
    // Load once per visit to this step; the host rebuilds `actions` on every render.
  }, []);

  const save = async () => {
    setSaving(true);
    await run(actions.enable);
    setSaving(false);
  };

  const { accountWikiId } = web;
  if (accountWikiId) {
    return (
      <Step title="Open this wiki" text="This wiki is in your account, but not in this browser yet.">
        <Button disabled={busy} onClick={() => run(() => actions.join(accountWikiId))}>
          Connect to account
        </Button>
      </Step>
    );
  }
  return (
    <Step
      title="Save this wiki"
      text="Your notes are encrypted in this browser first. Only you and people you share the wiki with can read them."
    >
      <Button disabled={busy} onClick={save}>
        {saving ? "Saving…" : "Save this wiki to your account"}
      </Button>
      {hasWikis && (
        <Button variant="link" disabled={busy} onClick={() => run(() => actions.openWeb("dashboard"))}>
          Open a wiki from your account
        </Button>
      )}
    </Step>
  );
};

const Keys = ({ busy, run, actions, onCreated }: StepProps & { onCreated: (recoveryKey: string) => void }) => {
  const [mode, setMode] = useState<"create" | "link" | "recovery">("create");
  const [recoveryKey, setRecoveryKey] = useState("");
  if (mode === "link") {
    return (
      <div className="flex flex-col gap-3">
        <LinkThisDevice run={run} actions={actions} />
        <Button type="button" variant="link" onClick={() => setMode("recovery")}>
          Use my recovery key instead
        </Button>
        <Button type="button" variant="link" onClick={() => setMode("create")}>
          This is my first device
        </Button>
      </div>
    );
  }
  const restoring = mode === "recovery";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (restoring) return void run(() => actions.restoreKeys(recoveryKey));
    void run(async () => onCreated(await actions.setupKeys()));
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={submit}>
      {restoring ? (
        <Step title="Restore your keys" text="Enter the recovery key you saved when you set up sync." />
      ) : (
        <Step
          title="Create your encryption keys"
          text="Your notes are encrypted on this device before they leave it. Next you get a recovery key: you need it to add other devices, and we cannot recover it for you."
        />
      )}
      {restoring && (
        <Field label="Recovery key">
          <Input
            id="sync-recovery-key"
            className="font-mono"
            autoComplete="off"
            spellCheck={false}
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
            value={recoveryKey}
            onChange={(e) => setRecoveryKey(e.target.value)}
          />
        </Field>
      )}
      <Button type="submit" disabled={busy || (restoring && !recoveryKey.trim())}>
        {restoring ? "Restore keys" : "Create keys"}
      </Button>
      <Button type="button" variant="link" onClick={() => setMode(restoring ? "create" : "link")}>
        {restoring ? "This is my first device" : "I already use sync on another device"}
      </Button>
    </form>
  );
};

const LINK_POLL_MS = 1500;

/** New device: shows a code to approve on a linked device, and waits. */
const LinkThisDevice = ({ run, actions }: Pick<StepProps, "run" | "actions">) => {
  const [code, setCode] = useState<string | null>(null);
  const [linked, setLinked] = useState(false);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (!live) return;
      if (await actions.finishLink()) {
        if (live) setLinked(true);
        return;
      }
      timer = setTimeout(() => void run(poll), LINK_POLL_MS);
    };
    void run(async () => {
      const shown = await actions.requestLink();
      if (!live) return;
      setCode(shown);
      await poll();
    });
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // Once per visit; the host rebuilds `actions` on every render.
  }, []);
  if (linked) return <Step title="Link this device" text="This device is linked." />;
  return (
    <Step
      title="Link this device"
      text="On a device that already syncs, open Sync, choose Link a new device and enter this code. Waiting for approval…"
    >
      {code && (
        <code className="w-full rounded-md border bg-muted px-3 py-2 text-center font-mono text-lg">{code}</code>
      )}
    </Step>
  );
};

const linkedOn = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });

const deviceName = (device: LinkedDevice) => {
  if (device.kind === "recovery") return "Recovery key";
  if (device.thisDevice) return "This device";
  return `Device linked ${linkedOn.format(new Date(device.createdAt))}`;
};

/** This account's devices: unlink one, or link a new one. */
/** Invites to other people's wikis; hidden when there are none. */
const Invites = ({ busy, run, actions }: StepProps) => {
  const [invites, setInvites] = useState<CollabMyInvite[]>([]);
  useEffect(() => {
    void run(async () => setInvites(await actions.listInvites()));
    // Once per visit; the host rebuilds `actions` on every render.
  }, []);
  if (invites.length === 0) return null;
  const accept = (id: string) =>
    run(async () => {
      await actions.acceptInvite(id);
      setInvites(await actions.listInvites());
    });
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-medium">Invites</h3>
      <ul className="flex flex-col divide-y rounded-md border">
        {invites.map((invite) => (
          <li key={invite.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <span>
              {invite.accepted
                ? `Accepted. The wiki appears here once ${invite.invitedByEmail} adds you.`
                : `${invite.invitedByEmail} invited you to ${invite.role === "viewer" ? "view" : "edit"} a wiki.`}
            </span>
            {!invite.accepted && (
              <Button size="sm" disabled={busy} onClick={() => accept(invite.id)}>
                Accept
              </Button>
            )}
            {invite.accepted && invite.invitedBy && <InviteNumber userId={invite.invitedBy} actions={actions} />}
          </li>
        ))}
      </ul>
    </section>
  );
};

/** The number the owner compares before adding; nothing for an account with no sync identity. */
const InviteNumber = ({ userId, actions }: { userId: string; actions: SyncPanelActions }) => {
  const [shown, setShown] = useState<[string, boolean] | null>(null);
  const [failed, setFailed] = useState("");
  useEffect(() => {
    let live = true;
    actions.safetyNumber(userId).then(
      (found) => live && setShown(found),
      (reason) => live && setFailed(reason instanceof Error ? reason.message : String(reason)),
    );
    return () => {
      live = false;
    };
    // Once per visit; the host rebuilds `actions` on every render.
  }, [userId]);
  if (failed && !failed.includes("has no identity")) {
    return <p className="w-full text-muted-foreground text-xs">{failed}</p>;
  }
  if (!shown) return null;
  const [number, differs] = shown;
  return (
    <div className="flex w-full flex-col gap-2">
      <p>Read this number to the person who invited you; they add you when it matches.</p>
      {differs && <p className="text-destructive">This number differs from the one you trusted before.</p>}
      <code className="bg-muted rounded px-2 py-1 font-mono text-sm leading-6">{number}</code>
    </div>
  );
};

const Devices = ({ busy, run, actions }: StepProps) => {
  const [devices, setDevices] = useState<LinkedDevice[] | null>(null);
  const [unlinking, setUnlinking] = useState<LinkedDevice | null>(null);
  const load = () => run(async () => setDevices(await actions.listDevices()));
  useEffect(() => {
    void load();
    // Once per visit; the host rebuilds `actions` on every render.
  }, []);
  const unlink = (device: LinkedDevice) =>
    run(async () => {
      await actions.unlinkDevice(device.id);
      setDevices(await actions.listDevices());
    });
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-medium">Devices</h3>
      {devices && (
        <ul className="flex flex-col divide-y rounded-md border">
          {devices.map((device) => (
            <li key={device.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <span>{deviceName(device)}</span>
              {device.kind === "device" && !device.thisDevice && (
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => setUnlinking(device)}>
                  Unlink
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <LinkNewDevice busy={busy} run={run} actions={actions} />
      <AlertDialog open={unlinking !== null} onOpenChange={(open) => !open && setUnlinking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Unlink this device?</AlertDialogTitle>
            <AlertDialogDescription>
              It stops syncing and can no longer read anything written after this. Your wikis get new keys, so other
              devices may take a moment to catch up.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => unlinking && void unlink(unlinking)}>Unlink device</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
};

/** Linked device: approves a new device by the code it shows. */
const LinkNewDevice = ({ busy, run, actions }: StepProps) => {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [done, setDone] = useState(false);
  if (done) return <p className="text-muted-foreground">Device linked. It can now sync your wikis.</p>;
  if (!open) {
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        Link a new device
      </Button>
    );
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await actions.approveLink(code);
      setDone(true);
    });
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={submit}>
      <Field label="Code shown on the new device">
        <Input
          id="sync-link-code"
          className="font-mono"
          autoComplete="off"
          spellCheck={false}
          placeholder="XXXX-XXXX-XXXX"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </Field>
      <Button type="submit" disabled={busy || !code.trim()}>
        Approve
      </Button>
    </form>
  );
};

/** Shows the new recovery key once, until the user confirms they saved it. */
const SaveRecoveryKey = ({ recoveryKey, onSaved }: { recoveryKey: string; onSaved: () => void }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(recoveryKey);
    setCopied(true);
  };
  return (
    <Step
      title="Save your recovery key"
      text="Store it in a password manager or write it down. You need it to add another device, and nobody, including us, can recover it for you."
    >
      {/* Wraps only between groups, never inside one. */}
      <code className="w-full rounded-md border bg-muted px-3 py-2 text-center font-mono text-sm select-all">
        {recoveryKey.split("-").map((group, i) => (
          <Fragment key={i}>
            {i > 0 && (
              <>
                -<wbr />
              </>
            )}
            {group}
          </Fragment>
        ))}
      </code>
      <Button variant="outline" onClick={copy}>
        {copied ? "Copied" : "Copy"}
      </Button>
      <Button onClick={onSaved}>I saved my recovery key</Button>
    </Step>
  );
};

const Step = ({ title, text, children }: { title: string; text: string; children?: ReactNode }) => (
  <section className="flex flex-col gap-2">
    <h3 className="font-medium">{title}</h3>
    <p className="text-muted-foreground">{text}</p>
    {children && <div className="flex flex-wrap gap-2">{children}</div>}
  </section>
);

const Field = ({ label, children }: { label: string; children: ReactNode & { props: { id: string } } }) => (
  <div className="flex flex-col gap-1.5">
    <label className="text-xs font-medium" htmlFor={children.props.id}>
      {label}
    </label>
    {children}
  </div>
);

const ordinal = (n: number) => {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
};

const freeRoundText = (status: SyncStatus) => {
  const changes = `${status.pending} ${status.pending === 1 ? "change waits" : "changes wait"}`;
  const time = status.nextRoundAt
    ? new Date(status.nextRoundAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "the next hour";
  const line = status.queuePosition ? `; this wiki is ${ordinal(status.queuePosition)} in line` : "";
  return `Free sync runs once an hour. ${changes} for ${time}${line}.`;
};

const statusTitle = (state: SyncDriverState) => {
  if (state.syncing) return "Syncing…";
  if (state.lastError || state.status?.unreadableFile) return "Sync paused";
  return "Sync is on";
};

const statusText = (state: SyncDriverState) => {
  const file = state.status?.unreadableFile;
  if (file) return `Sync waits because ${file} cannot be read.`;
  if (state.lastReport?.viewOnly && (!state.lastError || state.lastError === "network")) {
    return "View only: your changes stay on this device.";
  }
  if (state.lastError === "network") return "Offline. Changes upload when the connection is back.";
  if (state.lastError) return `Sync stopped (${state.lastError.replace("_", " ")}).`;
  const pending = state.status?.pending ?? 0;
  if (pending > 0) return `${pending} ${pending === 1 ? "change" : "changes"} waiting to upload`;
  if (state.lastSyncedAt) return `Up to date. Last synced ${new Date(state.lastSyncedAt).toLocaleTimeString()}.`;
  return "Up to date.";
};
