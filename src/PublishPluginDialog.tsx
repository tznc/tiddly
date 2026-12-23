import { useEffect, useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./components/alert-dialog";
import { registryPublish, twGetTiddler } from "./lib/api";

interface PublishPluginDialogProps {
  /** Title of the user plugin to publish, or null when closed. */
  title: string | null;
  /** Called once when the dialog closes, with what was published (null if not). */
  onDone: (published: { slug: string; version: string } | null) => void;
}

/** Asks before publishing a user plugin to the public registry: publishing shares it. */
const PublishPluginDialog = ({ title, onDone }: PublishPluginDialogProps) => {
  const [fields, setFields] = useState<Record<string, string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setFields(null);
    setError(null);
    if (!title) return;
    twGetTiddler(title)
      .then(setFields)
      .catch((err) => setError(String(err)));
  }, [title]);

  const publish = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (!title) return;
    setBusy(true);
    try {
      onDone(await registryPublish(title));
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const name = fields?.name || title || "";
  return (
    <AlertDialog open={title !== null} onOpenChange={(open) => !open && onDone(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Publish {name} {fields?.version ?? ""}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            It goes to the Tiddly plugin registry under your account. Anyone can see and install it, and its content
            cannot be taken back from people who already installed it.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={!fields || busy} onClick={publish}>
            Publish
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default PublishPluginDialog;
