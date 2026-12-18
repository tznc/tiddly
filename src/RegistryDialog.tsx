import { useEffect, useState } from "react";

import { Badge } from "./components/badge";
import { Button } from "./components/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./components/dialog";
import { Input } from "./components/input";
import { registryInstall, registrySearch } from "./lib/api";
import type { RegistryListing } from "./lib/types";

interface RegistryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the installed pack's title, which now waits for review. */
  onInstalled: (title: string) => void;
}

/** Browse the Tiddly plugin registry and install a plugin into this wiki. */
const RegistryDialog = ({ open, onOpenChange, onInstalled }: RegistryDialogProps) => {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<RegistryListing[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      registrySearch(query)
        .then((found) => !cancelled && (setResults(found), setError(null)))
        .catch((err) => !cancelled && setError(String(err)));
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const install = async (plugin: RegistryListing) => {
    setInstalling(plugin.slug);
    try {
      const title = await registryInstall(plugin.slug);
      onOpenChange(false);
      onInstalled(title);
    } catch (err) {
      setError(String(err));
    } finally {
      setInstalling(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Plugin registry</DialogTitle>
          <DialogDescription>
            Plugins shared by other Tiddly users. An installed plugin stays off until you review it.
          </DialogDescription>
        </DialogHeader>
        <Input aria-label="Search plugins" onChange={(e) => setQuery(e.target.value)} placeholder="Search plugins" value={query} />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {results?.length === 0 && <p className="text-sm text-muted-foreground">No plugins found.</p>}
        <ul className="flex flex-col divide-y divide-border">
          {results?.map((plugin) => (
            <li key={plugin.slug} className="flex items-center justify-between gap-4 py-2">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium">
                  {plugin.name}
                  <span className="text-xs font-normal text-muted-foreground">{plugin.latestVersion}</span>
                  {plugin.hasJavascript && <Badge variant="outline">JavaScript</Badge>}
                </p>
                <p className="text-xs text-muted-foreground">{plugin.description}</p>
              </div>
              <Button
                aria-label={`Install ${plugin.name}`}
                disabled={installing !== null}
                onClick={() => install(plugin)}
                size="sm"
                variant="outline"
              >
                Install
              </Button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
};

export default RegistryDialog;
