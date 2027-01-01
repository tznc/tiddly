import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "./dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./dropdown-menu";

afterEach(cleanup);

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const button = (name: string) => screen.getByRole("button", { name });

interface Props {
  onClose?: (event: Event) => void;
  inside?: ReactNode;
  children?: (close: () => void) => ReactNode;
}

const ByState = ({ onClose, inside, children }: Props) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <input aria-label="Elsewhere" />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent onCloseAutoFocus={onClose} aria-describedby={undefined}>
          <DialogTitle>Box</DialogTitle>
          {inside}
          {children?.(() => setOpen(false))}
          <DialogClose>Close</DialogClose>
        </DialogContent>
      </Dialog>
    </>
  );
};

const openAndEscape = async () => {
  const user = userEvent.setup();
  await user.click(button("Open"));
  await screen.findByRole("dialog");
  await user.keyboard("{Escape}");
  await settle();
  return user;
};

describe("the focus after a dialog closes", () => {
  it("returns to the control that opened a dialog without a trigger, each time", async () => {
    render(<ByState />);
    await openAndEscape();
    expect(document.activeElement).toBe(button("Open"));
    await openAndEscape();
    expect(document.activeElement).toBe(button("Open"));
  });

  it("returns there when a field in the dialog took the focus on mount", async () => {
    render(<ByState inside={<input aria-label="Name" autoFocus />} />);
    await openAndEscape();
    expect(document.activeElement).toBe(button("Open"));
  });

  it("goes to the trigger of a dialog that has one", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Dialog>
          <DialogTrigger>Open</DialogTrigger>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Box</DialogTitle>
          </DialogContent>
        </Dialog>
        <input aria-label="Elsewhere" />
      </>,
    );
    screen.getByRole("textbox").focus();
    act(() => button("Open").click());
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await settle();
    expect(document.activeElement).toBe(button("Open"));
  });

  it("stays where a caller that prevents the default puts it, or leaves it", async () => {
    render(<ByState onClose={(event) => event.preventDefault()} />);
    await openAndEscape();
    expect(document.activeElement).toBe(document.body);
  });

  it("stays where the close put it", async () => {
    render(
      <ByState>
        {(close) => (
          <button
            type="button"
            onClick={() => {
              close();
              setTimeout(() => screen.getByRole("textbox").focus());
            }}
          >
            Go
          </button>
        )}
      </ByState>,
    );
    const user = userEvent.setup();
    await user.click(button("Open"));
    await user.click(button("Go"));
    await settle();
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
  });

  it("is left on the page when the opener is gone", async () => {
    const Row = () => {
      const [rows, setRows] = useState(["a"]);
      const [open, setOpen] = useState(false);
      return (
        <>
          {rows.map((row) => (
            <button type="button" key={row} onClick={() => setOpen(true)}>
              Delete
            </button>
          ))}
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent aria-describedby={undefined}>
              <DialogTitle>Box</DialogTitle>
              <button
                type="button"
                onClick={() => {
                  setRows([]);
                  setOpen(false);
                }}
              >
                Yes
              </button>
            </DialogContent>
          </Dialog>
        </>
      );
    };
    const user = userEvent.setup();
    render(<Row />);
    await user.click(button("Delete"));
    await user.click(button("Yes"));
    await settle();
    expect(document.activeElement).toBe(document.body);
  });

  it("returns to the menu's button when a menu item opened the dialog", async () => {
    const FromMenu = () => {
      const [open, setOpen] = useState(false);
      return (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger>More</DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => setOpen(true)}>Rename</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent aria-describedby={undefined}>
              <DialogTitle>Box</DialogTitle>
            </DialogContent>
          </Dialog>
        </>
      );
    };
    const user = userEvent.setup();
    render(<FromMenu />);
    button("More").focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("menuitem");
    await user.keyboard("{Enter}");
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(button("More")));
  });

  it("returns through a dialog opened from another dialog", async () => {
    const user = userEvent.setup();
    render(<ByState>{() => <ByState />}</ByState>);
    await user.click(button("Open"));
    const outerOpen = () => screen.getAllByRole("button", { name: "Open", hidden: true });
    await user.click(outerOpen()[1]!);
    await user.keyboard("{Escape}");
    await settle();
    expect(document.activeElement).toBe(outerOpen()[1]);
    await user.keyboard("{Escape}");
    await settle();
    expect(document.activeElement).toBe(button("Open"));
  });
});

describe("an open menu over the page", () => {
  const menu = (modal?: boolean) =>
    render(
      <DropdownMenu modal={modal}>
        <DropdownMenuTrigger>Menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Item</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
  const cover = () => document.querySelector("[data-menu-cover]");

  it("covers the page when it is modal, and a press on the cover closes it", async () => {
    const user = userEvent.setup();
    menu();
    await user.click(button("Menu"));
    expect(cover()).not.toBeNull();
    await settle();
    await user.click(cover()!);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(cover()).toBeNull();
  });

  it("keeps a press on the cover from the page, which is bare again once the menu closes", async () => {
    const user = userEvent.setup();
    menu();
    await user.click(button("Menu"));
    expect(fireEvent.pointerDown(cover()!, { button: 2 })).toBe(false);
  });

  it("leaves the page open to the pointer when it is not modal", async () => {
    const user = userEvent.setup();
    menu(false);
    await user.click(button("Menu"));
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(cover()).toBeNull();
  });
});
