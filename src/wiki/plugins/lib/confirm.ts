export interface ConfirmRequest {
  /** A question that names the item, such as `Delete “Plan” forever?`. */
  title: string;
  /** One sentence on what is lost. */
  text: string;
  /** The verb on the red button. */
  action: string;
}

export const CONFIRM_EVENT = "tiddly:confirm";
export type ConfirmEvent = CustomEvent<{ request: ConfirmRequest; answer: (confirmed: boolean) => void }>;

/**
 * Asks before a deletion, from React or plain DOM code. Use it instead of `window.confirm`,
 * which returns false without a dialog on macOS. Resolves to true only when the user picks
 * `action`; resolves to false at once while another question is open. The wiki can change
 * while the dialog is open, so check that the item is still there before you delete it.
 *
 * The shell draws the dialog (`installConfirmDialog`), so a plugin needs no React for this.
 */
export const confirmInWiki = (request: ConfirmRequest): Promise<boolean> =>
  new Promise((resolve) => {
    const event: ConfirmEvent = new CustomEvent(CONFIRM_EVENT, {
      cancelable: true,
      detail: { request, answer: resolve },
    });
    const ignored = window.dispatchEvent(event);
    if (ignored) resolve(false);
  });
