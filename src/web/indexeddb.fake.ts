// For tests: the part of IndexedDB that wiki-storage.ts uses, with one object
// store. A transaction's writes land together when it commits, and it counts them.

type Request = { result?: unknown; error?: unknown; onsuccess?: () => void; onupgradeneeded?: () => void };
type Range = { includes: (key: string) => boolean };

const size = (value: unknown) =>
  typeof value === "string" ? value.length : value instanceof Uint8Array ? value.length : JSON.stringify(value).length;

export const fakeIndexedDB = () => {
  const records = new Map<string, unknown>();
  /** Keys and bytes of every committed put and delete. */
  const writes: { key: string; bytes: number }[] = [];
  let failure: string | undefined;
  let refusal: string | undefined;

  const transaction = () => {
    const staged = new Map(records);
    const done: typeof writes = [];
    const queue: (() => void)[] = [];
    let aborted = false;
    const tx = {
      error: null as unknown,
      oncomplete: () => {},
      onabort: () => {},
      objectStore: () => store,
      abort: () => void (aborted = true),
    };
    const request = (work: () => unknown) => {
      const req: Request = {};
      queue.push(() => {
        req.result = work();
        req.onsuccess?.();
      });
      return req;
    };
    const matching = (range: Range) => [...staged.keys()].filter((key) => range.includes(key));
    const store = {
      get: (key: string) => request(() => staged.get(key)),
      count: (key: string) => request(() => Number(staged.has(key))),
      put: (value: unknown, key: string) => {
        if (refusal) {
          const name = refusal;
          refusal = undefined;
          throw new DOMException("the value was refused", name);
        }
        return request(() => {
          staged.set(key, value);
          done.push({ key, bytes: size(value) });
        });
      },
      delete: (at: string | Range) =>
        request(() => {
          for (const key of typeof at === "string" ? [at] : matching(at)) {
            if (staged.delete(key)) done.push({ key, bytes: 0 });
          }
        }),
    };
    const abort = (name: string) => {
      tx.error = new DOMException("the transaction failed", name);
      tx.onabort();
    };
    const step = () => {
      if (aborted) return;
      const next = queue.shift();
      if (next) {
        try {
          next();
        } catch {
          return abort("AbortError");
        }
        return queueMicrotask(step);
      }
      if (failure) {
        const name = failure;
        failure = undefined;
        return abort(name);
      }
      records.clear();
      for (const [key, value] of staged) records.set(key, value);
      writes.push(...done);
      tx.oncomplete();
    };
    setTimeout(step);
    return tx;
  };

  const factory = {
    open: () => {
      const req: Request = { result: { transaction, close: () => {}, createObjectStore: () => {} } };
      setTimeout(() => req.onsuccess?.());
      return req;
    },
  };
  const keyRange = {
    bound: (lower: string, upper: string) => ({ includes: (key: string) => key >= lower && key < upper }),
  };
  return {
    records,
    writes,
    factory,
    keyRange,
    failNextCommit: (name: string) => void (failure = name),
    /** Makes the next put throw at once, as for a value too large to copy. */
    refuseNextPut: (name: string) => void (refusal = name),
  };
};
