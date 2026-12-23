import type { TauriBridge } from "../../bridge";

type CiteBridge = Partial<Pick<TauriBridge, "cite_render" | "cite_references">>;
type BridgeHost = { __TW_TAURI_BRIDGE__?: CiteBridge };

/** The Tauri bridge, looked up when needed: like the syncadaptor, fall back to the parent window. */
export const citeBridge = (): CiteBridge | undefined => {
  const own = (window as unknown as BridgeHost).__TW_TAURI_BRIDGE__;
  if (own) return own;
  try {
    return (window.parent as unknown as BridgeHost | null)?.__TW_TAURI_BRIDGE__;
  } catch {
    return undefined;
  }
};
