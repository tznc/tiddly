import type { ButtonHTMLAttributes } from "react";
import { forwardRef } from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../../lib/utils";

// The padding makes a text-sm line --control-h tall. It is not a height, so cards and wrapped labels still grow.
// An icon plus its margin is as tall as a text-sm line, so icon and text buttons are the same height.
const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-md border border-input bg-background px-3 py-[calc((var(--control-h)-1.25rem)/2-1px)] text-sm text-foreground shadow-sm transition-[color,background-color,border-color,opacity,scale] duration-(--dur-1) ease-(--ease-out) active:scale-[var(--press)] hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0 [&_svg]:my-[calc((1.25rem-var(--icon-size))/2)]",
  {
    variants: {
      variant: {
        default: "",
        ghost: "border-transparent bg-transparent shadow-none hover:bg-accent",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90 hover:text-destructive-foreground",
      },
      size: {
        default: "",
        icon: "size-(--icon-button) shrink-0 justify-center p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, ...props },
  ref,
) {
  return <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
});
