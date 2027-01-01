import { type ElementType, forwardRef, useState } from "react";

/** The focused control. For a menu item, which leaves with its menu, the menu's button. */
const focusedControl = (): HTMLElement | null => {
  let element = document.activeElement as HTMLElement | null;
  for (let menu; (menu = element?.closest('[role="menu"][aria-labelledby]')); ) {
    element = document.getElementById(menu.getAttribute("aria-labelledby")!);
  }
  return element;
};

/**
 * Wraps a Radix dialog's content. Radix gives the focus back to a DialogTrigger only, so a
 * dialog without one would drop it on the page.
 */
export const returnFocus = <C,>(Content: C): C => {
  const Base = Content as ElementType;
  return forwardRef<HTMLElement, { onCloseAutoFocus?: (event: Event) => void }>((props, ref) => {
    // Read while rendering: an autoFocus field takes the focus before any effect runs.
    const [opener] = useState(focusedControl);
    return (
      <Base
        {...props}
        ref={ref}
        onCloseAutoFocus={(event: Event) => {
          props.onCloseAutoFocus?.(event);
          if (event.defaultPrevented) return;
          // Radix focuses a trigger after this handler, so look once it has.
          queueMicrotask(() => {
            if (document.activeElement === document.body) opener?.focus({ preventScroll: true });
          });
        }}
      />
    );
  }) as unknown as C;
};
