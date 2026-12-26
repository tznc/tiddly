import { openUrl } from "@tauri-apps/plugin-opener";
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./components/alert-dialog";
import { Badge } from "./components/badge";
import { Button } from "./components/button";
import { Field, FieldDescription, FieldLabel } from "./components/field";
import { Input } from "./components/input";
import {
  type AccountCalendar,
  type CalendarProvider,
  calendarSyncCalendars,
  calendarSyncCancelSignIn,
  calendarSyncLink,
  calendarSyncNow,
  calendarSyncSignIn,
  calendarSyncSignOut,
  type CalendarSyncStatus,
  calendarSyncStatus,
  calendarSyncUnlink,
  type LinkedCalendar,
} from "./lib/api";
import { listenInWindow } from "./lib/listen-in-window";

const PROVIDERS: Record<CalendarProvider, string> = { google: "Google", microsoft: "Microsoft", icloud: "iCloud" };
const APP_PASSWORDS_URL = "https://account.apple.com/account/manage";

type Account = CalendarSyncStatus["accounts"][number];
/** Runs a command, shows its error, and reloads the status. */
type Run = (action: () => Promise<unknown>) => Promise<void>;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

const state = (calendar: LinkedCalendar) => {
  if (calendar.signedOut) return "Signed out";
  if (calendar.question) return "Waiting for your answer";
  if (calendar.error) return "Not synced";
  if (!calendar.lastSynced) return "Waiting for the first sync";
  const time = new Date(calendar.lastSynced);
  return `Synced ${time.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;
};

/** What a sync asks before it goes on, before and after the count, and the button that says yes. */
const QUESTIONS = {
  deleteNotes: ["Events gone from the calendar", "Delete their notes in this wiki too?", "Delete event notes"],
  deleteEvents: ["Event notes gone from this wiki", "Delete their events in the calendar too?", "Delete events"],
  sendNotes: ["Event notes from before you linked the calendar", "Send them to the calendar?", "Send events"],
};

const Problem = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="text-sm text-destructive">
    {children}
  </p>
);

const CalendarRow = ({ calendar, account, run }: { calendar: LinkedCalendar; account?: Account; run: Run }) => {
  const { id, name, question, problems } = calendar;
  const [what, ask, yes] = question ? QUESTIONS[question.ask] : [];
  return (
    <div role="group" aria-label={name} className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-medium">
            <span className="truncate">{name}</span>
            {!calendar.writable && <Badge variant="outline">Read only</Badge>}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {account?.label} · {state(calendar)}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          aria-label={`Unlink ${name}`}
          onClick={() => void run(() => calendarSyncUnlink(id))}
        >
          Unlink
        </Button>
      </div>
      {calendar.signedOut && account && <Problem>Sign in to {account.label} again to go on syncing.</Problem>}
      {calendar.error && <Problem>{calendar.error}</Problem>}
      {question && (
        <div className="space-y-2 text-sm">
          <p>{`${what}: ${question.count}. ${ask}`}</p>
          <Button
            size="sm"
            variant={question.ask === "sendNotes" ? "default" : "destructive"}
            onClick={() => void run(() => calendarSyncNow(id, question))}
          >
            {yes}
          </Button>
        </div>
      )}
      {problems.length > 0 && (
        <div className="text-sm">
          <p>These events were not sent:</p>
          <ul className="list-disc pl-5 text-muted-foreground">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

type AccountRowProps = {
  account: Account;
  linked: LinkedCalendar[];
  onLink: (calendar: AccountCalendar) => void;
  run: Run;
};

const AccountRow = ({ account, linked, onLink, run }: AccountRowProps) => {
  const [calendars, setCalendars] = useState<AccountCalendar[] | null>(null);
  const ids = new Set(linked.filter((c) => c.accountId === account.id).map((c) => c.remoteId));
  return (
    <div role="group" aria-label={account.label} className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{account.label}</p>
          <p className="text-xs text-muted-foreground">{PROVIDERS[account.provider]}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            size="sm"
            onClick={() =>
              void run(async () => setCalendars(calendars ? null : await calendarSyncCalendars(account.id)))
            }
          >
            {calendars ? "Hide calendars" : "Choose calendars"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void run(() => calendarSyncSignOut(account.id))}>
            Sign out
          </Button>
        </div>
      </div>
      {calendars?.length === 0 && <p className="text-sm text-muted-foreground">This account has no calendars.</p>}
      {calendars?.map((calendar) => (
        <div key={calendar.id} className="flex items-center justify-between gap-2 text-sm">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{calendar.name}</span>
            {!calendar.writable && <Badge variant="outline">Read only</Badge>}
          </span>
          {ids.has(calendar.id) ? (
            <Badge>Linked</Badge>
          ) : (
            <Button size="sm" variant="outline" aria-label={`Link ${calendar.name}`} onClick={() => onLink(calendar)}>
              Link
            </Button>
          )}
        </div>
      ))}
    </div>
  );
};

const ICloudForm = ({ onSignIn }: { onSignIn: (email: string, password: string) => void }) => {
  const id = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSignIn(email.trim(), password.trim());
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-border p-3">
      <Field>
        <FieldLabel htmlFor={`${id}-email`}>Apple Account email</FieldLabel>
        <Input id={`${id}-email`} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-password`}>App-specific password</FieldLabel>
        <Input
          id={`${id}-password`}
          type="password"
          autoComplete="off"
          required
          aria-describedby={`${id}-help`}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <FieldDescription id={`${id}-help`}>
          Not your Apple Account password. Create one under Sign-In and Security.
        </FieldDescription>
      </Field>
      <div className="flex gap-2">
        <Button size="sm" type="submit">
          Sign in
        </Button>
        <Button size="sm" type="button" variant="outline" onClick={() => void openUrl(APP_PASSWORDS_URL)}>
          Create a password
        </Button>
      </div>
    </form>
  );
};

/** Accounts belong to this computer; linked calendars belong to the open wiki on this computer. */
export const CalendarSettings = () => {
  const [status, setStatus] = useState<CalendarSyncStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [icloud, setICloud] = useState(false);
  const [signingIn, setSigningIn] = useState<CalendarProvider | null>(null);
  const [asking, setAsking] = useState<{ accountId: string; calendar: AccountCalendar } | null>(null);

  const load = useCallback(() => calendarSyncStatus().then(setStatus, (err) => setError(message(err))), []);
  useEffect(() => {
    void load();
    const listening = listenInWindow("calendar-sync-changed", () => void load());
    return () => void listening.then((stop) => stop());
  }, [load]);

  const run: Run = async (action) => {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(message(err));
    }
    await load();
  };
  const signIn = async (provider: CalendarProvider, email?: string, password?: string) => {
    setSigningIn(provider);
    await run(() =>
      calendarSyncSignIn(provider, email, password).then(
        () => setICloud(false),
        (err) => {
          if (!message(err).includes("was cancelled")) throw err;
        },
      ),
    );
    setSigningIn(null);
  };
  const link = (accountId: string, { id, name, writable }: AccountCalendar) =>
    run(() => calendarSyncLink(accountId, id, name, writable));

  if (!status) return <p className="text-sm text-muted-foreground">{error ?? "Loading…"}</p>;
  const { accounts, calendars, providers } = status;
  if (!providers.length) return <p className="text-sm text-muted-foreground">Calendar sync needs the desktop app.</p>;
  return (
    <div className="space-y-6">
      {error && <Problem>{error}</Problem>}
      {calendars.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium">Linked to this wiki</h3>
            <Button size="sm" variant="outline" onClick={() => void run(() => calendarSyncNow(null, null))}>
              Sync now
            </Button>
          </div>
          {calendars.map((calendar) => (
            <CalendarRow
              key={calendar.id}
              calendar={calendar}
              account={accounts.find((account) => account.id === calendar.accountId)}
              run={run}
            />
          ))}
          <p className="text-xs text-muted-foreground">
            To send an event to a calendar, enter the calendar's name in the event's Calendar field. Events sync while
            this wiki is open in Tiddly.
          </p>
        </section>
      )}
      <section className="space-y-2">
        <h3 className="text-sm font-medium">Accounts</h3>
        {accounts.map((account) => (
          <AccountRow
            key={account.id}
            account={account}
            linked={calendars}
            run={run}
            onLink={(calendar) =>
              status.wikiIsSynced ? setAsking({ accountId: account.id, calendar }) : void link(account.id, calendar)
            }
          />
        ))}
        {signingIn && signingIn !== "icloud" ? (
          <div className="flex items-center justify-between gap-2 text-sm">
            <span>Finish in your browser to sign in to {PROVIDERS[signingIn]}.</span>
            <Button size="sm" variant="outline" onClick={() => void calendarSyncCancelSignIn()}>
              Cancel
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">Add an account:</span>
            {providers.map((provider) => (
              <Button
                key={provider}
                size="sm"
                variant="outline"
                disabled={signingIn !== null}
                onClick={() => (provider === "icloud" ? setICloud(!icloud) : void signIn(provider))}
              >
                {PROVIDERS[provider]}
              </Button>
            ))}
          </div>
        )}
        {icloud && <ICloudForm onSignIn={(email, password) => void signIn("icloud", email, password)} />}
      </section>
      <AlertDialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Link {asking?.calendar.name} to a synced wiki?</AlertDialogTitle>
            <AlertDialogDescription>
              This wiki syncs to your Tiddly account. Everyone you share it with can read the events of this calendar.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => asking && void link(asking.accountId, asking.calendar)}>
              Link calendar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
