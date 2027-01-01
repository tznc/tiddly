import { useCallback, useEffect, useState, type FormEvent, type ReactElement } from "react";
import { ShieldCheck, Users } from "lucide-react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { ActivityFeed } from "./activity";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import type { CollabMember, CollabRole, CollabWikiInvite } from "../../../lib/api";

type CollabBridge = {
  collab_members: () => Promise<CollabMember[]>;
  collab_wiki_invites: () => Promise<CollabWikiInvite[]>;
  collab_invite: (email: string, role: "editor" | "viewer") => Promise<string>;
  collab_cancel_invite: (id: string) => Promise<void>;
  collab_add_accepted: (userId: string, role: CollabRole, number: string) => Promise<[string, boolean] | null>;
  collab_remove_member: (userId: string) => Promise<void>;
  sync_safety_number: (userId: string) => Promise<[string, boolean]>;
  sync_confirm_identity: (userId: string, number: string) => Promise<[string, boolean] | null>;
};

declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: Partial<CollabBridge> };

const requireBridge = (): CollabBridge => {
  const bridge = window.__TW_TAURI_BRIDGE__;
  if (!bridge || typeof bridge.collab_members !== "function") {
    throw new Error("Sharing is unavailable: the app bridge is missing.");
  }
  return bridge as CollabBridge;
};

const ROLE_LABEL: Record<CollabRole, string> = {
  owner: "Owner",
  editor: "Editor",
  viewer: "Viewer",
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Commands reject with `"<code>: <message>"`; show the message. */
const readable = (error: unknown): string => {
  const text = errorText(error);
  const match = /^[a-z_]+: (.*)$/s.exec(text);
  return match ? match[1] : text;
};

/** A Share button for the page controls, opening the members dialog.
 *  `onOpen` navigates to a tiddler picked in the activity feed. */
export function ShareButton({ onOpen }: { onOpen?: (title: string) => void }): ReactElement {
  const [open, setOpen] = useState(false);
  const openTiddler = (title: string) => {
    setOpen(false);
    onOpen?.(title);
  };
  const setUpSync = () => {
    setOpen(false);
    window.parent.postMessage({ type: "tiddly:open-sync" }, "*");
  };
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="text-muted-foreground"
        aria-label="Share"
        title="Share this wiki"
        onClick={() => setOpen(true)}
      >
        <Users aria-hidden />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl">
          {open && <ShareDialogBody onOpen={openTiddler} onSetUpSync={setUpSync} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ShareDialogBody({
  onOpen,
  onSetUpSync,
}: {
  onOpen: (title: string) => void;
  onSetUpSync: () => void;
}): ReactElement {
  const [tab, setTab] = useState<"members" | "activity">("members");
  const [members, setMembers] = useState<CollabMember[] | null>(null);
  const [invites, setInvites] = useState<CollabWikiInvite[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notSynced, setNotSynced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<CollabMember | null>(null);
  const [verifying, setVerifying] = useState<
    (Pick<CollabMember, "userId" | "displayName"> & { add?: CollabRole }) | null
  >(null);

  const run = useCallback(async (action: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (reason) {
      if (errorText(reason).startsWith("not_linked:")) setNotSynced(true);
      // "declined": the user said no in the app's own dialog.
      else if (!errorText(reason).startsWith("declined:")) setError(readable(reason));
    } finally {
      setBusy(false);
    }
  }, []);

  const reload = useCallback(async () => {
    const bridge = requireBridge();
    const [nextMembers, nextInvites] = await Promise.all([bridge.collab_members(), bridge.collab_wiki_invites()]);
    setMembers(nextMembers);
    setInvites(nextInvites);
  }, []);
  const load = useCallback(() => run(reload), [reload, run]);
  useEffect(() => void load(), [load]);

  const amOwner = members?.some((m) => m.isMe && m.role === "owner") ?? false;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Share this wiki</DialogTitle>
        <DialogDescription>
          Editors can change it and viewers can only read it, end-to-end encrypted. Compare safety numbers to be sure
          you share with the right person.
        </DialogDescription>
      </DialogHeader>
      <div role="tablist">
        <Tabs className="border-b px-4">
          {(["members", "activity"] as const).map((name) => (
            <TabsTrigger
              key={name}
              role="tab"
              aria-selected={tab === name}
              active={tab === name}
              onClick={() => setTab(name)}
            >
              {name === "members" ? "Members" : "Activity"}
            </TabsTrigger>
          ))}
        </Tabs>
      </div>
      {tab === "activity" && (
        <DialogBody>
          <ActivityFeed onOpen={onOpen} />
        </DialogBody>
      )}
      <DialogBody className="flex flex-col gap-4 pt-5" hidden={tab !== "members"}>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {notSynced ? (
          <div className="flex flex-col items-start gap-3 text-sm">
            <p>This wiki is only on this device. Set up sync to share it with other people.</p>
            <Button onClick={onSetUpSync}>Set up sync</Button>
          </div>
        ) : members === null ? (
          error ? (
            <Button className="self-start" onClick={load}>
              Try again
            </Button>
          ) : (
            <p className="text-muted-foreground text-sm">Loading members…</p>
          )
        ) : (
          <ul className="flex flex-col divide-y rounded-md border">
            {members.map((member) => (
              <li key={member.userId} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{member.displayName}</span>
                  <span className="text-muted-foreground truncate text-xs">{member.email}</span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {member.isMe && <Badge>You</Badge>}
                  <Badge>{ROLE_LABEL[member.role]}</Badge>
                  {!member.isMe && (
                    <Button variant="ghost" disabled={busy} onClick={() => setVerifying(member)}>
                      Safety number
                    </Button>
                  )}
                  {amOwner && member.role !== "owner" && (
                    <Button variant="ghost" disabled={busy} onClick={() => setRemoving(member)}>
                      Remove
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {removing && (
          <div className="flex flex-col gap-2 rounded-md border border-destructive/40 p-3 text-sm">
            <p>
              {removing.displayName} loses access. The wiki gets a new key, so they cannot read anything written after
              this.
            </p>
            <div className="flex gap-2">
              <Button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await requireBridge().collab_remove_member(removing.userId);
                    setRemoving(null);
                    await reload();
                  })
                }
              >
                Remove {removing.displayName}
              </Button>
              <Button variant="ghost" onClick={() => setRemoving(null)}>
                Keep
              </Button>
            </div>
          </div>
        )}

        {verifying && (
          <SafetyNumber
            key={`${verifying.userId}${verifying.add ? ":add" : ""}`}
            member={verifying}
            run={run}
            busy={busy}
            onConfirm={async (number) => {
              const bridge = requireBridge();
              if (!verifying.add) return bridge.sync_confirm_identity(verifying.userId, number);
              try {
                const now = await bridge.collab_add_accepted(verifying.userId, verifying.add, number);
                if (now === null) await reload();
                return now;
              } catch (reason) {
                // The user said no in the app's own dialog, so nothing was sent.
                if (errorText(reason).startsWith("declined:")) throw reason;
                // The add may have reached the server: show what it holds now.
                setVerifying(null);
                await reload().catch(() => {});
                throw reason;
              }
            }}
            onDone={() => setVerifying(null)}
          />
        )}

        {amOwner && (
          <InviteForm
            busy={busy}
            onInvite={(email, role) =>
              run(async () => {
                await requireBridge().collab_invite(email, role);
                await reload();
              })
            }
          />
        )}

        {amOwner && invites.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Invites</h3>
            <ul className="flex flex-col divide-y rounded-md border">
              {invites.map((invite) => {
                const { acceptedBy } = invite;
                return (
                  <li key={invite.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate">{invite.email}</span>
                      <span className="text-muted-foreground text-xs">
                        {ROLE_LABEL[invite.role]} ·{" "}
                        {invite.accepted ? "Accepted, waiting for you to add them" : "Waiting for them to accept"}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {acceptedBy && (
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() =>
                            setVerifying({ userId: acceptedBy, displayName: invite.email, add: invite.role })
                          }
                        >
                          Compare and add
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        aria-label="Cancel invite"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            await requireBridge().collab_cancel_invite(invite.id);
                            await reload();
                          })
                        }
                      >
                        Cancel
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </DialogBody>
    </>
  );
}

function InviteForm({
  busy,
  onInvite,
}: {
  busy: boolean;
  onInvite: (email: string, role: "editor" | "viewer") => Promise<void>;
}): ReactElement {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"editor" | "viewer">("editor");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void onInvite(email.trim(), role).then(() => setEmail(""));
  };
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-medium">
        Email
        <Input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="name@example.com"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium">
        Role
        <NativeSelect size="sm" value={role} onChange={(e) => setRole(e.target.value as "editor" | "viewer")}>
          <NativeSelectOption value="editor">Editor</NativeSelectOption>
          <NativeSelectOption value="viewer">Viewer</NativeSelectOption>
        </NativeSelect>
      </label>
      <Button type="submit" disabled={busy || !email.trim()}>
        Invite
      </Button>
    </form>
  );
}

function SafetyNumber({
  member,
  run,
  busy,
  onConfirm,
  onDone,
}: {
  member: Pick<CollabMember, "userId" | "displayName"> & { add?: CollabRole };
  run: (action: () => Promise<void>) => Promise<void>;
  busy: boolean;
  /** Returns the number the account has now, if it is not `number`. */
  onConfirm: (number: string) => Promise<[string, boolean] | null>;
  onDone: () => void;
}): ReactElement {
  const [number, setNumber] = useState<string | null>(null);
  const [moved, setMoved] = useState(false);
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    void run(async () => {
      const [current, differs] = await requireBridge().sync_safety_number(member.userId);
      setNumber(current);
      setChanged(differs);
    });
  }, [member.userId, run]);
  return (
    <div className="flex flex-col gap-2 rounded-md border p-3 text-sm">
      <p>
        Compare this number with {member.displayName}, in person or over a call. If it matches on both screens, you
        share with the right person.
      </p>
      {moved && (
        <p role="alert" className="text-destructive">
          This number changed since you opened it, so{" "}
          {member.add ? "nobody was added" : "nothing was marked as verified"}. Compare the new number.
        </p>
      )}
      {changed && <p className="text-destructive">This number differs from the one you trusted before.</p>}
      {number && <code className="bg-muted rounded px-2 py-1 font-mono text-sm leading-6">{number}</code>}
      <div className="flex gap-2">
        <Button
          disabled={busy || !number}
          onClick={() =>
            run(async () => {
              if (!number) return;
              const now = await onConfirm(number);
              if (now !== null) {
                setNumber(now[0]);
                setChanged(now[1]);
                setMoved(true);
                return;
              }
              onDone();
            })
          }
        >
          <ShieldCheck aria-hidden />
          {member.add ? "Numbers match, add" : "Mark as verified"}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  );
}
