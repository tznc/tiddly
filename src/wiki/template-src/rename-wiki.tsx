import { type FormEvent, useEffect, useState } from "react";

import { Button } from "../plugins/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../plugins/components/ui/dialog";
import { Input } from "../plugins/components/ui/input";
import { Label } from "../plugins/components/ui/label";

const BUTTON = "justify-center max-sm:min-h-[44px] pointer-coarse:min-h-[44px]";

interface RenameWikiDialogProps {
  open: boolean;
  name: string;
  onOpenChange: (open: boolean) => void;
  onRename: (name: string) => Promise<void>;
}

/** Asks for the open wiki's new name. */
export const RenameWikiDialog = ({ open, name, onOpenChange, onRename }: RenameWikiDialogProps) => {
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setValue(name);
    setError(null);
  }, [open]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const next = value.trim();
    if (!next) return;
    try {
      if (next !== name) await onRename(next);
      onOpenChange(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Rename wiki</DialogTitle>
            <DialogDescription>Changes the name that Tiddly shows. The wiki's folder keeps its name.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="rename-wiki-name">Name</Label>
            <Input
              id="rename-wiki-name"
              autoFocus
              maxLength={200}
              value={value}
              onChange={(event) => setValue(event.currentTarget.value)}
              onFocus={(event) => event.currentTarget.select()}
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" className={BUTTON} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="default" className={BUTTON} disabled={!value.trim()}>
              Rename
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
