import { type RefObject, useEffect, useRef, useState } from "react";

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
import {
  pluginReview,
  pluginToolReply,
  registryInstall,
  registrySearch,
  setPluginDisabled,
  twGetTiddler,
  twPutTiddler,
} from "./lib/api";
import { listenInWindow } from "./lib/listen-in-window";
import { SCAN_KINDS } from "./lib/plugin-scan/findings";
import { scanPlugin } from "./lib/plugin-scan/run";
import PluginReviewDialog from "./PluginReviewDialog";
import PublishPluginDialog from "./PublishPluginDialog";

type ToolArgs = Record<string, unknown>;

const USER_NAMESPACE = "$:/plugins/user/";

const PREVIEW_TIMEOUT_MS = 30000;

/**
 * Boots the wiki with a draft pack in a hidden sandboxed frame: `allow-scripts` without
 * `allow-same-origin` gives it an opaque origin and no Tauri bridge, so the draft can run
 * before approval but cannot reach disk or the app. Resolves with the frame's
 * `tiddly:preview-result` (PNG, errors, visible text).
 */
export const runPluginPreview = (args: ToolArgs, id: number, iframeSrc: string) =>
  new Promise<unknown>((resolve, reject) => {
    const title = String(args.plugin ?? "");
    twGetTiddler(title)
      .then((pack) => {
        const width = Number(args.width) || 1280;
        const height = Number(args.height) || 800;
        const frame = document.createElement("iframe");
        frame.title = "Plugin preview";
        frame.setAttribute("sandbox", "allow-scripts");
        frame.setAttribute("aria-hidden", "true");
        frame.style.cssText = `position:fixed;inset:0;width:${width}px;height:${height}px;border:0;opacity:0;pointer-events:none;z-index:-1`;
        frame.name = JSON.stringify({
          id,
          open: args.open ?? null,
          packs: [pack],
          seed: Object.values(args.seed ?? {}),
        });
        const finish = (action: () => void) => {
          window.clearTimeout(timer);
          window.removeEventListener("message", onMessage);
          frame.remove();
          action();
        };
        const onMessage = (event: MessageEvent) => {
          if (event.source !== frame.contentWindow || event.data?.type !== "tiddly:preview-result") return;
          const { png, errors, text } = event.data as { png: string | null; errors: string[]; text: string };
          finish(() => resolve({ png, errors, text }));
        };
        const timer = window.setTimeout(
          () => finish(() => reject(new Error("The preview did not finish rendering in time."))),
          PREVIEW_TIMEOUT_MS,
        );
        window.addEventListener("message", onMessage);
        frame.src = `${iframeSrc}${iframeSrc.includes("?") ? "&" : "?"}preview=1`;
        document.body.append(frame);
      })
      .catch(reject);
  });

const reply = (id: number, result: unknown, error: string | null = null) =>
  pluginToolReply(id, result, error).catch((err) => console.error("[tiddly] failed to answer a plugin tool call", err));

/** Adds what the scanner finds to a validation from the wiki page, which does not carry the scanner. */
const withRisks = async (title: string, validation: object) => {
  const fields = await twGetTiddler(title).catch(() => null);
  // Built-in plugins are not in the wiki folder.
  if (!fields)
    return { ...validation, risks: [{ tiddler: title, message: "Not checked: this wiki has no saved copy of it." }] };
  const findings = await scanPlugin(fields);
  const risks = findings.map(({ kind, tiddler, line }) => ({
    tiddler,
    message: `${SCAN_KINDS[kind].text} (line ${line}).`,
  }));
  return { ...validation, risks };
};

/**
 * For an update from the workshop, which writes the new pack over the running one before the
 * review: puts the running pack back when the user says no, so it loads at the next start.
 * Only when the workshop says it replaced that pack, or a deleted plugin would come back.
 * This writes the pack only. It loads only if the approval the user gave it still matches.
 */
const keepRunning = (title: string, iframeRef: RefObject<HTMLIFrameElement | null>) => {
  const booted = window.__TIDDLY_BOOT_PLUGINS__;
  const running = booted?.find((pack) => pack.title === title);
  if (!running) return undefined;
  const asked = pluginReview(title).then(
    ({ hash }) => hash,
    () => null,
  );
  const restore = async () => {
    const [hash, current] = await Promise.all([asked, pluginReview(title)]);
    // Something else wrote the pack during the review, or the wiki started again: leave it.
    if (current.hash !== hash || window.__TIDDLY_BOOT_PLUGINS__ !== booted) return;
    await twPutTiddler(title, running);
    iframeRef.current?.contentWindow?.postMessage({ type: "tiddly:files-changed" }, "*");
  };
  return () => void restore().catch((err) => console.error("[tiddly] failed to keep the old plugin version", err));
};

/**
 * Runs the app's agent plugin tool calls (`plugin-tool-request`, from the tool channel).
 * Tools that need the user or shell-only commands run here; the rest go to the wiki
 * iframe as `tiddly:plugin-tool` and its answer comes back as `tiddly:plugin-tool-result`.
 */
export const usePluginTools = ({
  iframeRef,
  pending,
  onPluginsChanged,
}: {
  iframeRef: RefObject<HTMLIFrameElement | null>;
  /** Packs pending review, passed along with iframe calls (the iframe cannot tell). */
  pending: RefObject<string[]>;
  /** Re-read the boot state and reboot the wiki. */
  onPluginsChanged: () => void;
}) => {
  const [review, setReview] = useState<{ id: number | null; title: string; decline?: () => void } | null>(null);
  const [publish, setPublish] = useState<{ id: number; title: string } | null>(null);
  // The agent's open request to turn a plugin back on: its code runs again, so the user decides.
  const [turnOn, setTurnOn] = useState<{ name: string; answer: (accepted: boolean) => void } | null>(null);
  const asking = useRef(false);
  const approved = useRef(false);
  // The open review's call id; cleared on the first close so the agent gets one answer.
  const reviewId = useRef<number | null>(null);
  const changed = useRef(onPluginsChanged);
  changed.current = onPluginsChanged;

  useEffect(() => {
    const shellTools: Record<string, (id: number, args: ToolArgs) => Promise<void> | void> = {
      plugin_request_enable: (id, args) => {
        approved.current = false;
        reviewId.current = id;
        setReview({ id, title: String(args.plugin ?? "") });
      },
      plugin_preview: async (id, args) => {
        const base = window.__TIDDLY_WIKI_IFRAME_SRC__ ?? "/wiki/index.html";
        await reply(id, await runPluginPreview(args, id, base));
      },
      registry_search: async (id, args) => {
        await reply(id, await registrySearch(String(args.query ?? "")));
      },
      registry_install: async (id, args) => {
        const title = await registryInstall(String(args.slug ?? ""));
        await reply(id, { title, status: "pending-review" });
      },
      plugin_publish: async (id, args) => {
        const title = String(args.plugin ?? "");
        if (!title.startsWith(USER_NAMESPACE)) {
          await reply(id, null, "Only user plugins ($:/plugins/user/...) can be published.");
          return;
        }
        setPublish({ id, title });
      },
      plugin_disable: async (id, args) => {
        const title = String(args.plugin ?? "");
        if (!title.startsWith(USER_NAMESPACE)) {
          await reply(id, null, "Agents can only turn user plugins ($:/plugins/user/...) on or off.");
          return;
        }
        const disabled = args.disabled !== false;
        if (!disabled) {
          if (asking.current) {
            await reply(id, null, "The user has not answered the last question yet.");
            return;
          }
          asking.current = true;
          try {
            const name = (await twGetTiddler(title))?.name || title.slice(USER_NAMESPACE.length);
            const accepted = await new Promise<boolean>((answer) => setTurnOn({ name, answer }));
            setTurnOn(null);
            if (!accepted) {
              await reply(id, { disabled: true });
              return;
            }
          } finally {
            asking.current = false;
          }
        }
        await setPluginDisabled(title, disabled);
        await reply(id, { disabled });
        changed.current();
      },
    };

    /** Plugins the wiki page is validating, by call id. */
    const validating = new Map<number, string>();
    const unlisten = listenInWindow<{ id: number; name: string; arguments: ToolArgs }>(
      "plugin-tool-request",
      (event) => {
        const { id, name, arguments: args } = event.payload;
        const shellTool = shellTools[name];
        if (shellTool) {
          Promise.resolve(shellTool(id, args ?? {})).catch((err) => reply(id, null, String(err)));
          return;
        }
        const frame = iframeRef.current?.contentWindow;
        if (!frame) {
          reply(id, null, "The wiki is not open.");
          return;
        }
        if (name === "plugin_validate") validating.set(id, String(args?.plugin ?? ""));
        frame.postMessage(
          { type: "tiddly:plugin-tool", id, name, arguments: args, context: { pending: pending.current } },
          "*",
        );
      },
    );

    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      // The workshop asks for this. Nothing runs before the user approves it in the dialog.
      if (event.data?.type === "tiddly:review-plugin" && String(event.data.title).startsWith(USER_NAMESPACE)) {
        const title = String(event.data.title);
        const decline = event.data.keep ? keepRunning(title, iframeRef) : undefined;
        setReview({ id: null, title, decline });
        return;
      }
      // The workshop deleted a plugin that was running, and has saved that.
      if (event.data?.type === "tiddly:restart-wiki") {
        changed.current();
        return;
      }
      if (event.data?.type !== "tiddly:plugin-tool-result") return;
      const { id, result, error } = event.data as { id: number; result?: unknown; error?: string };
      const written = result as { title: string; validation?: object } | undefined;
      const title = validating.get(id);
      validating.delete(id);
      const answer = async () => {
        if (title && result) return withRisks(title, result);
        if (!written?.validation) return result ?? null;
        return { ...written, validation: await withRisks(written.title, written.validation) };
      };
      answer().then(
        (full) => reply(id, full, error ?? null),
        (err) => reply(id, null, String(err)),
      );
    };
    window.addEventListener("message", onMessage);
    return () => {
      unlisten.then((fn) => fn());
      window.removeEventListener("message", onMessage);
    };
  }, [iframeRef, pending]);

  return (
    <>
      <AlertDialog open={turnOn !== null} onOpenChange={(open) => !open && turnOn?.answer(false)}>
        <AlertDialogContent className="wrap-anywhere">
          <AlertDialogHeader>
            <AlertDialogTitle>Turn on plugin {turnOn?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              An agent asks to turn it on. The wiki reloads and the plugin's code runs again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not now</AlertDialogCancel>
            <AlertDialogAction onClick={() => turnOn?.answer(true)}>Turn on and reload</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <PublishPluginDialog
        title={publish?.title ?? null}
        onDone={(published) => {
          if (publish) reply(publish.id, published ? { published: true, ...published } : { published: false });
          setPublish(null);
        }}
      />
      <PluginReviewDialog
        title={review?.title ?? null}
        onApproved={async () => {
          approved.current = true;
          // A plugin the user turned off before stays off when only its content is approved.
          if (review?.id === null) await setPluginDisabled(review.title, false);
          changed.current();
        }}
        onDecline={review?.decline}
        onClose={() => {
          if (reviewId.current !== null) reply(reviewId.current, { approved: approved.current });
          reviewId.current = null;
          setReview(null);
        }}
      />
    </>
  );
};
