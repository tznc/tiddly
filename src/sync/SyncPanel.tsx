import { useState, type FormEvent, type ReactNode } from "react";

import { Button } from "../components/button";
import { Input } from "../components/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "../components/sheet";
import type { SyncDriverState } from "./driver";

export interface SyncPanelActions {
  sendCode: (email: string) => Promise<void>;
  verifyCode: (email: string, code: string) => Promise<void>;
  setupKeys: (passphrase: string) => Promise<void>;
  restoreKeys: (passphrase: string) => Promise<void>;
  enable: () => Promise<void>;
  syncNow: () => void;
  openBilling: (action: "checkout" | "portal") => Promise<void>;
  signOut: () => Promise<void>;
}

const MIN_PASSPHRASE_LENGTH = 12;

/** Sync setup and status for the open wiki: sign in, keys, enable, status. */
export const SyncPanel = ({
  open,
  onOpenChange,
  state,
  actions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: SyncDriverState;
  actions: SyncPanelActions;
}) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Runs an action, showing its error in the panel. */
  const run = async (action: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const status = state.status;
  let body: ReactNode;
  if (!status || !status.signedIn) {
    body = <SignIn busy={busy} run={run} actions={actions} />;
  } else if (!status.keysReady) {
    body = <Keys busy={busy} run={run} actions={actions} />;
  } else if (state.lastError === "payment_required") {
    body = (
      <Step title="Sync needs a subscription" text="Subscribe to sync this wiki across your devices. Your notes stay on this device either way.">
        <Button disabled={busy} onClick={() => run(() => actions.openBilling("checkout"))}>
          Subscribe
        </Button>
      </Step>
    );
  } else if (!status.linkedWikiId) {
    body = (
      <Step title="Sync this wiki" text="Uploads this wiki, encrypted on this device. Only you and people you share it with can read it.">
        <Button disabled={busy} onClick={() => run(actions.enable)}>
          Turn on sync for this wiki
        </Button>
      </Step>
    );
  } else {
    body = (
      <Step title={statusTitle(state)} text={statusText(state)}>
        <Button disabled={state.syncing} onClick={actions.syncNow}>
          Sync now
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => run(() => actions.openBilling("portal"))}>
          Manage subscription
        </Button>
      </Step>
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Sync</SheetTitle>
          <SheetDescription>End-to-end encrypted sync across your devices.</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4">
          {body}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </div>
        {status?.signedIn && (
          <SheetFooter>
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

const SignIn = ({ busy, run, actions }: StepProps) => {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!sent) void run(async () => {
      await actions.sendCode(email);
      setSent(true);
    });
    else void run(() => actions.verifyCode(email, code));
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={submit}>
      <Step title="Sign in" text={sent ? `Enter the code we sent to ${email}.` : "We email you a sign-in code."} />
      <Field label="Email">
        <Input id="sync-email" type="email" autoComplete="email" required value={email} disabled={sent} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      {sent && (
        <Field label="Code">
          <Input id="sync-code" inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value.trim())} />
        </Field>
      )}
      <Button type="submit" disabled={busy}>
        {sent ? "Sign in" : "Email me a code"}
      </Button>
    </form>
  );
};

const Keys = ({ busy, run, actions }: StepProps) => {
  const [restoring, setRestoring] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [repeat, setRepeat] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (restoring) return void run(() => actions.restoreKeys(passphrase));
    if (passphrase.length < MIN_PASSPHRASE_LENGTH) return setProblem(`Use at least ${MIN_PASSPHRASE_LENGTH} characters.`);
    if (passphrase !== repeat) return setProblem("The passphrases do not match.");
    setProblem(null);
    void run(() => actions.setupKeys(passphrase));
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={submit}>
      {restoring ? (
        <Step title="Restore your keys" text="Enter the recovery passphrase you chose on your first device." />
      ) : (
        <Step
          title="Create your encryption keys"
          text="Your notes are encrypted before they leave this device. Choose a recovery passphrase to unlock them on your other devices. We cannot recover it for you."
        />
      )}
      <Field label="Recovery passphrase">
        <Input id="sync-passphrase" type="password" autoComplete={restoring ? "current-password" : "new-password"} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
      </Field>
      {!restoring && (
        <Field label="Repeat passphrase">
          <Input id="sync-passphrase-repeat" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
        </Field>
      )}
      {problem && <p className="text-destructive">{problem}</p>}
      <Button type="submit" disabled={busy}>
        {restoring ? "Restore keys" : "Create keys"}
      </Button>
      <Button type="button" variant="link" onClick={() => setRestoring(!restoring)}>
        {restoring ? "This is my first device" : "I already use sync on another device"}
      </Button>
    </form>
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

const statusTitle = (state: SyncDriverState) => {
  if (state.syncing) return "Syncing…";
  if (state.lastError) return "Sync paused";
  return "Sync is on";
};

const statusText = (state: SyncDriverState) => {
  if (state.lastError === "network") return "Offline. Changes upload when the connection is back.";
  if (state.lastError) return `Sync stopped (${state.lastError.replace("_", " ")}).`;
  const pending = state.status?.pending ?? 0;
  if (pending > 0) return `${pending} ${pending === 1 ? "change" : "changes"} waiting to upload`;
  if (state.lastSyncedAt) return `Up to date. Last synced ${new Date(state.lastSyncedAt).toLocaleTimeString()}.`;
  return "Up to date.";
};
