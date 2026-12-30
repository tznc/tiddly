import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogTitle } from "./alert-dialog";
import { Dialog, DialogContent, DialogTitle } from "./dialog";
import { Sheet, SheetContent, SheetTitle } from "./sheet";

afterEach(cleanup);

type Box = (open: boolean, onOpenChange: (open: boolean) => void) => ReactNode;

const ByState = ({ box }: { box: Box }) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {box(open, setOpen)}
    </>
  );
};

const boxes: [string, Box][] = [
  [
    "dialog",
    (open, onOpenChange) => (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Box</DialogTitle>
        </DialogContent>
      </Dialog>
    ),
  ],
  [
    "alert dialog",
    (open, onOpenChange) => (
      <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogContent aria-describedby={undefined}>
          <AlertDialogTitle>Box</AlertDialogTitle>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
        </AlertDialogContent>
      </AlertDialog>
    ),
  ],
  [
    "sheet",
    (open, onOpenChange) => (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle>Box</SheetTitle>
        </SheetContent>
      </Sheet>
    ),
  ],
];

describe("the focus after a shell dialog closes", () => {
  it.each(boxes)("returns to the control that opened the %s without a trigger", async (_name, box) => {
    const user = userEvent.setup();
    render(<ByState box={box} />);
    await user.click(screen.getByRole("button", { name: "Open" }));
    await user.keyboard("{Escape}");
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open" }));
  });
});
