/** Follows what a plugin leaves running in the preview, so that an edit can end it and errors can be shown. */

type Listener = EventListenerOrEventListenerObject;
type FocusWindow = Window & { HTMLElement: typeof HTMLElement; EventTarget: typeof EventTarget; Node: typeof Node };

/**
 * Wraps the window's timers and listeners. `onError` gets what a callback throws: WebKit hides the
 * message of such an error from a sandbox. The returned function ends the timers and listeners that
 * are left. Call this before the UI kit loads, because React keeps the functions it finds then.
 */
export const watchWindow = (win: FocusWindow, onError: (error: unknown) => void) => {
  const running = new Set<() => void>();
  const guard =
    (callback: (...values: never[]) => unknown, done?: () => void) =>
    (...values: never[]) => {
      done?.();
      try {
        return callback(...values);
      } catch (error) {
        onError(error);
      }
    };

  const { setTimeout, setInterval, requestAnimationFrame, clearTimeout, clearInterval, cancelAnimationFrame } = win;
  const isFunction = (value: unknown): value is (...values: never[]) => unknown => typeof value === "function";
  win.setTimeout = ((callback: unknown, delay = 0, ...values: never[]) => {
    if (!isFunction(callback)) return 0;
    const stop = () => clearTimeout.call(win, id);
    const id: number = setTimeout.call(
      win,
      guard(callback, () => running.delete(stop)) as TimerHandler,
      delay,
      ...values,
    );
    // The wiki reports its own changes with a delay of 0, and must not lose one.
    if (delay > 0) running.add(stop);
    return id;
  }) as never;
  win.setInterval = ((callback: unknown, delay = 0, ...values: never[]) => {
    if (!isFunction(callback)) return 0;
    const id: number = setInterval.call(win, guard(callback) as TimerHandler, delay, ...values);
    running.add(() => clearInterval.call(win, id));
    return id;
  }) as never;
  win.requestAnimationFrame = (callback) => {
    const stop = () => cancelAnimationFrame.call(win, id);
    const id = requestAnimationFrame.call(win, guard(callback, () => running.delete(stop)) as FrameRequestCallback);
    running.add(stop);
    return id;
  };

  const { prototype } = win.EventTarget;
  const { addEventListener, removeEventListener } = prototype;
  const wrapped = new WeakMap<object, EventListener>();
  prototype.addEventListener = function (type: string, listener: Listener | null, options?) {
    if (!listener) return;
    const target = this ?? win;
    let wrapper = wrapped.get(listener);
    if (!wrapper) {
      wrapper = function (this: unknown, event: Event) {
        try {
          if (typeof listener === "function") listener.call(this as EventTarget, event);
          else listener.handleEvent(event);
        } catch (error) {
          onError(error);
        }
      };
      wrapped.set(listener, wrapper);
    }
    addEventListener.call(target, type, wrapper, options);
    // Those on elements go away with the page's content.
    if (!(target instanceof win.Node) || target === win.document) {
      const added = wrapper;
      running.add(() => removeEventListener.call(target, type, added, options));
    }
  };
  prototype.removeEventListener = function (type: string, listener: Listener | null, options?) {
    removeEventListener.call(this ?? win, type, (listener && wrapped.get(listener)) ?? listener, options);
  };

  return () => {
    for (const stop of running) stop();
    running.clear();
  };
};

/** Lets the plugin take the keyboard only after the user has used the preview, not from the code editor. */
export const guardFocus = (win: FocusWindow) => {
  let used = false;
  for (const type of ["pointerdown", "keydown"]) win.addEventListener(type, () => (used = true), true);
  const { prototype } = win.HTMLElement;
  const { focus } = prototype;
  prototype.focus = function (options) {
    if (used || win.document.hasFocus()) focus.call(this, options);
  };
  return () => {
    used = false;
  };
};
