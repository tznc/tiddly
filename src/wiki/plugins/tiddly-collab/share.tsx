import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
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
import type { CollabMember, CollabRole, CollabSharedKey, CollabWikiInvite } from "../../../lib/api";

type CollabBridge = {
  collab_members: () => Promise<CollabMember[]>;
  collab_wiki_invites: () => Promise<CollabWikiInvite[]>;
  collab_invite: (email: string, role: "editor" | "viewer") => Promise<string>;
  collab_cancel_invite: (id: string) => Promise<void>;
  collab_add_accepted: () => Promise<CollabSharedKey>;
  collab_remove_member: (userId: string) => Promise<void>;
  sync_safety_number: (userId: string) => Promise<string>;
  sync_confirm_identity: (userId: string, number: string) => Promise<string | null>;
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

/** Brings a message or panel that opens below the fold into view. */
const reveal = (element: Element | null) => element?.scrollIntoView?.({ block: "nearest" });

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
  const [verifying, setVerifying] = useState<Pick<CollabMember, "userId" | "displayName"> | null>(null);
  const [changed, setChanged] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [removal, setRemoval] = useState(false);
  const [failed, setFailed] = useState<CollabSharedKey["failed"]>([]);

  const run = useCallback(async (action: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (reason) {
      if (errorText(reason).startsWith("not_linked:")) setNotSynced(true);
      else setError(readable(reason));
    } finally {
      setBusy(false);
    }
  }, []);

  const reload = useCallback(async () => {
    const bridge = requireBridge();
    const [nextMembers, nextInvites] = await Promise.all([bridge.collab_members(), bridge.collab_wiki_invites()]);
    setMembers(nextMembers);
    setInvites(nextInvites);
    return { members: nextMembers, invites: nextInvites };
  }, []);

  const refresh = useCallback(async () => {
    const loaded = await reload();
    const amOwner = loaded.members.some((m) => m.isMe && m.role === "owner");
    // Invitees who accepted get the wiki key from the owner's device.
    if (amOwner && loaded.invites.some((i) => i.accepted)) {
      setAdding(true);
      try {
        const shared = await requireBridge().collab_add_accepted();
        setChanged(shared.changed);
        setFailed(shared.failed);
        if (shared.added > 0) await reload();
      } finally {
        setAdding(false);
      }
    }
  }, [reload]);
  const load = useCallback(() => run(refresh), [refresh, run]);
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
      <DialogBody className="flex flex-col gap-4 pt-4" hidden={tab !== "members"}>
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
                    setRemoval(true);
                    try {
                      // An invite they have not accepted yet would let them back in.
                      const email = removing.email.toLowerCase();
                      for (const invite of (await reload()).invites) {
                        if (invite.email === email && !invite.accepted) {
                          await requireBridge().collab_cancel_invite(invite.id);
                        }
                      }
                      await requireBridge().collab_remove_member(removing.userId);
                      setRemoving(null);
                      await reload();
                    } finally {
                      setRemoval(false);
                    }
                  })
                }
              >
                {removal ? "Removing…" : `Remove ${removing.displayName}`}
              </Button>
              <Button variant="ghost" disabled={removal} onClick={() => setRemoving(null)}>
                Keep
              </Button>
            </div>
          </div>
        )}

        {verifying && (
          <SafetyNumber
            key={verifying.userId}
            member={verifying}
            run={run}
            busy={busy}
            onVerified={refresh}
            onDone={() => setVerifying(null)}
          />
        )}

        {amOwner && <InviteForm busy={busy} run={run} reload={reload} />}

        {amOwner && invites.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Invites</h3>
            <ul className="flex flex-col divide-y rounded-md border">
              {invites.map((invite) => {
                const heldBack = changed.find((userId) => userId === invite.acceptedBy);
                const failure = failed.find((f) => f.userId === invite.acceptedBy);
                const isMember = members?.some(
                  (m) => m.userId === invite.acceptedBy || m.email.toLowerCase() === invite.email,
                );
                return (
                  <li key={invite.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate">{invite.email}</span>
                      <span className="text-muted-foreground text-xs">
                        {ROLE_LABEL[invite.role]} ·{" "}
                        {isMember ? (
                          "Already a member, so this invite changes nothing"
                        ) : heldBack ? (
                          <span className="text-destructive">Not shared: check the safety number</span>
                        ) : failure ? (
                          <span className="text-destructive">Not shared: {failure.reason}</span>
                        ) : invite.accepted ? (
                          adding ? (
                            "Accepted, sharing the key…"
                          ) : (
                            "Accepted. Not added yet."
                          )
                        ) : (
                          "Waiting for them to accept"
                        )}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {heldBack && (
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() =>
                            setVerifying({
                              userId: heldBack,
                              displayName: invite.email,
                            })
                          }
                        >
                          Safety number
                        </Button>
                      )}
                      {invite.accepted && !heldBack && !isMember && !adding && (
                        <Button variant="ghost" disabled={busy} onClick={load}>
                          Try again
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
  run,
  reload,
}: {
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  reload: () => Promise<unknown>;
}): ReactElement {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"editor" | "viewer">("editor");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ invited?: string; error?: string }>({});
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const address = email.trim();
    setResult({});
    setSending(true);
    void run(async () => {
      try {
        await requireBridge().collab_invite(address, role);
      } catch (reason) {
        setResult({ error: readable(reason) });
        return;
      } finally {
        setSending(false);
      }
      setEmail("");
      setResult({ invited: address });
      await reload();
    });
  };
  return (
    <div>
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
          {sending ? "Inviting…" : "Invite"}
        </Button>
      </form>
      {result.error && (
        <p role="alert" ref={reveal} className="text-destructive mt-2 text-sm">
          {result.error}
        </p>
      )}
      <p role="status">
        {result.invited && (
          <span ref={reveal} className="mt-2 block text-sm">
            Invited {result.invited}. Tiddly sends no email: ask them to open File &gt; Sync…, sign in with this address
            and accept.
          </span>
        )}
      </p>
    </div>
  );
}

function SafetyNumber({
  member,
  run,
  busy,
  onVerified,
  onDone,
}: {
  member: Pick<CollabMember, "userId" | "displayName">;
  run: (action: () => Promise<void>) => Promise<void>;
  busy: boolean;
  onVerified: () => Promise<void>;
  onDone: () => void;
}): ReactElement {
  const [number, setNumber] = useState<string | null>(null);
  const [moved, setMoved] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => panel.current?.focus({ preventScroll: true }), []);
  // Again when the number arrives, which makes the panel taller.
  useEffect(() => void reveal(panel.current), [number]);
  useEffect(() => {
    void run(async () => setNumber(await requireBridge().sync_safety_number(member.userId)));
  }, [member.userId, run]);
  return (
    <div
      ref={panel}
      role="group"
      aria-label="Safety number"
      tabIndex={-1}
      className="focus-visible:ring-ring/50 flex flex-col gap-2 rounded-md border p-3 text-sm outline-none focus-visible:ring-[3px]"
    >
      <p>
        Compare this number with {member.displayName}, in person or over a call. If it matches on both screens, you
        share with the right person.
      </p>
      {moved && (
        <p role="alert" className="text-destructive">
          This number changed since you opened it, so nothing was marked as verified. Compare the new number.
        </p>
      )}
      {number && <code className="bg-muted rounded px-2 py-1 font-mono text-sm leading-6">{number}</code>}
      <div className="flex gap-2">
        <Button
          disabled={busy || !number}
          onClick={() =>
            run(async () => {
              if (!number) return;
              const now = await requireBridge().sync_confirm_identity(member.userId, number);
              if (now !== null) {
                setNumber(now);
                setMoved(true);
                return;
              }
              onDone();
              // An invitee held back by the old number gets the key now.
              await onVerified();
            })
          }
        >
          <ShieldCheck aria-hidden />
          Mark as verified
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  );
}
