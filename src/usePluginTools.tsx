import { listen } from "@tauri-apps/api/event";
import { type RefObject, useEffect, useRef, useState } from "react";

import { pluginToolReply, setPluginDisabled } from "./lib/api";
import PluginReviewDialog from "./PluginReviewDialog";

type ToolArgs = Record<string, unknown>;

const USER_NAMESPACE = "$:/plugins/user/";

const reply = (id: number, result: unknown, error: string | null = null) =>
  pluginToolReply(id, result, error).catch((err) => console.error("[tiddly] failed to answer a plugin tool call", err));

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
  const [review, setReview] = useState<{ id: number; title: string } | null>(null);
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
      plugin_disable: async (id, args) => {
        const title = String(args.plugin ?? "");
        if (!title.startsWith(USER_NAMESPACE)) {
          await reply(id, null, "Agents can only turn user plugins ($:/plugins/user/...) on or off.");
          return;
        }
        const disabled = args.disabled !== false;
        await setPluginDisabled(title, disabled);
        await reply(id, { disabled });
        changed.current();
      },
    };

    const unlisten = listen<{ id: number; name: string; arguments: ToolArgs }>("plugin-tool-request", (event) => {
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
      frame.postMessage({ type: "tiddly:plugin-tool", id, name, arguments: args, context: { pending: pending.current } }, "*");
    });

    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== "tiddly:plugin-tool-result" || event.source !== iframeRef.current?.contentWindow) return;
      const { id, result, error } = event.data as { id: number; result?: unknown; error?: string };
      reply(id, result ?? null, error ?? null);
    };
    window.addEventListener("message", onMessage);
    return () => {
      unlisten.then((fn) => fn());
      window.removeEventListener("message", onMessage);
    };
  }, [iframeRef, pending]);

  return (
    <PluginReviewDialog
      title={review?.title ?? null}
      onApproved={() => {
        approved.current = true;
        changed.current();
      }}
      onClose={() => {
        if (reviewId.current !== null) reply(reviewId.current, { approved: approved.current });
        reviewId.current = null;
        setReview(null);
      }}
    />
  );
};
