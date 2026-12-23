import { describe, expect, it, vi } from "vitest";
import { wikiLock } from "./one-tab";

type Held = { release: () => void; steal: () => void };

const browser = () => {
  let holder: Held | undefined;
  const waiting: (() => void)[] = [];
  const listeners = new Map<object, () => void>();

  const grant = (body: () => Promise<void>) =>
    new Promise<void>((resolve, reject) => {
      const mine: Held = {
        release: () => {
          if (holder !== mine) return;
          holder = undefined;
          resolve();
          waiting.shift()?.();
        },
        steal: () => reject(new DOMException("stolen", "AbortError")),
      };
      holder = mine;
      void body().then(mine.release);
    });

  const request = (_name: string, options: LockOptions, body: () => Promise<void>) => {
    if (options.steal) {
      holder?.steal();
      return grant(body);
    }
    if (!holder) return grant(body);
    return new Promise<void>((resolve, reject) => {
      const start = () => grant(body).then(resolve, reject);
      waiting.push(start);
      options.signal?.addEventListener("abort", () => {
        const at = waiting.indexOf(start);
        if (at < 0) return;
        waiting.splice(at, 1);
        reject(options.signal?.reason);
      });
    });
  };

  const tab = (finish = vi.fn(async () => {})) => {
    const lost = vi.fn();
    const channel = {
      postMessage: () => listeners.forEach((listen, other) => other !== channel && listen()),
      addEventListener: (_type: string, listen: () => void) => void listeners.set(channel, listen),
    };
    const lock = wikiLock("garden", { finish, lost }, { locks: { request }, others: channel, wait: 10, patience: 50 });
    return { ...lock, finish, lost };
  };
  return { tab };
};

describe("wikiLock", () => {
  it("lets one tab open a wiki and refuses the second", async () => {
    const { tab } = browser();
    const [first, second] = [tab(), tab()];
    await expect(first.hold()).resolves.toBe(true);
    await expect(second.hold()).resolves.toBe(false);
    expect(first.lost).not.toHaveBeenCalled();
  });

  it("hands the wiki over only after the first tab has saved and stopped", async () => {
    const { tab } = browser();
    const order: string[] = [];
    const first = tab(
      vi.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        order.push("saved");
      }),
    );
    first.lost.mockImplementation(() => order.push("stopped"));
    const second = tab();
    await first.hold();
    await second.take().then(() => order.push("opened"));
    expect(order).toEqual(["saved", "stopped", "opened"]);
    await expect(first.hold()).resolves.toBe(false);
  });

  it("takes the wiki from a tab that does not answer, and stops that tab", async () => {
    const { tab } = browser();
    const asleep = tab(vi.fn(() => new Promise<void>(() => {})));
    const second = tab();
    await asleep.hold();
    await second.take();
    expect(asleep.lost).toHaveBeenCalledOnce();
    await expect(tab().hold()).resolves.toBe(false);
  });

  it("can take the wiki back", async () => {
    const { tab } = browser();
    const [first, second] = [tab(), tab()];
    await first.hold();
    await second.take();
    await first.take();
    expect(second.lost).toHaveBeenCalledOnce();
  });
});
