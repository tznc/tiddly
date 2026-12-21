import { type ReactNode, useEffect, useState } from "react";

import { Badge } from "./components/badge";
import { Button } from "./components/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./components/dialog";
import { Input } from "./components/input";
import { catalogInstall, catalogList, registryInstall, registrySearch } from "./lib/api";
import type { CatalogEntry, RegistryListing } from "./lib/types";
import { FIRST_PARTY_PLUGINS, pluginTitle } from "./wiki/plugins/registry";

interface RegistryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the installed pack's title, which now waits for review. */
  onInstalled: (title: string) => void;
  /** Titles of plugins currently disabled in this wiki. */
  disabledPlugins: string[];
  /** Turns a disabled built-in plugin back on. */
  onEnable: (title: string) => void;
}

interface PluginRowProps {
  name: string;
  version: string;
  description: string;
  badge?: ReactNode;
  disabled: boolean;
  onInstall: () => void;
  actionLabel?: string;
  actionAriaLabel?: string;
}

const PluginRow = ({
  name,
  version,
  description,
  badge,
  disabled,
  onInstall,
  actionLabel = "Install",
  actionAriaLabel = `Install ${name}`,
}: PluginRowProps) => (
  <li className="flex items-center justify-between gap-4 py-2">
    <div className="min-w-0">
      <p className="flex items-center gap-2 text-sm font-medium">
        {name}
        <span className="text-xs font-normal text-muted-foreground">{version}</span>
        {badge}
      </p>
      <p className="text-xs text-muted-foreground">{description}</p>
    </div>
    <Button aria-label={actionAriaLabel} disabled={disabled} onClick={onInstall} size="sm" variant="outline">
      {actionLabel}
    </Button>
  </li>
);

interface TrustSectionProps {
  label: string;
  note: string;
  children: ReactNode;
}

/** One trust level: who made these plugins and who checked them. */
const TrustSection = ({ label, note, children }: TrustSectionProps) => (
  <section className="flex flex-col gap-1">
    <h3 className="text-sm font-medium">{label}</h3>
    <p className="text-xs text-muted-foreground">{note}</p>
    <ul aria-label={label} className="flex flex-col divide-y divide-border">
      {children}
    </ul>
  </section>
);

const matches = (entry: { name: string; description: string }, query: string) =>
  `${entry.name} ${entry.description}`.toLowerCase().includes(query.trim().toLowerCase());

/** Browse the pinned Tiddly catalog and the plugin registry, and install a plugin into this wiki. */
const RegistryDialog = ({ open, onOpenChange, onInstalled, disabledPlugins, onEnable }: RegistryDialogProps) => {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<RegistryListing[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    catalogList()
      .then((entries) => !cancelled && setCatalog(entries))
      .catch((err) => !cancelled && setError(String(err)));
    return () => {
      cancelled = true;
    };
  }, [open]);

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

  const install = async (key: string, run: () => Promise<string>) => {
    setInstalling(key);
    try {
      const title = await run();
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
            Plugins and themes for this wiki, grouped by who made and checked them. A downloaded plugin stays off until
            you review it.
          </DialogDescription>
        </DialogHeader>
        <Input
          aria-label="Search plugins"
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search plugins"
          value={query}
        />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {FIRST_PARTY_PLUGINS.some((plugin) => matches(plugin, query)) && (
          <TrustSection label="Built-in" note="Ships with Tiddly. Turn one on to use it in this wiki.">
            {FIRST_PARTY_PLUGINS.filter((plugin) => matches(plugin, query)).map((plugin) => {
              const off = disabledPlugins.includes(pluginTitle(plugin.slug));
              return (
                <PluginRow
                  actionAriaLabel={off ? `Enable ${plugin.name}` : `${plugin.name} enabled`}
                  actionLabel={off ? "Enable" : "Enabled"}
                  description={plugin.description}
                  disabled={!off || installing !== null}
                  key={plugin.slug}
                  name={plugin.name}
                  onInstall={() => onEnable(pluginTitle(plugin.slug))}
                  version=""
                />
              );
            })}
          </TrustSection>
        )}
        {catalog.some((entry) => matches(entry, query)) && (
          <TrustSection
            label="Tiddly catalog"
            note="Picked by Tiddly and pinned to a checksum, so the file you get is the one Tiddly checked."
          >
            {catalog
              .filter((entry) => matches(entry, query))
              .map((entry) => (
                <PluginRow
                  badge={entry.kind === "theme" && <Badge variant="outline">Theme</Badge>}
                  description={entry.description}
                  disabled={installing !== null}
                  key={entry.id}
                  name={entry.name}
                  onInstall={() => install(entry.id, () => catalogInstall(entry.id))}
                  version={entry.version}
                />
              ))}
          </TrustSection>
        )}
        <TrustSection
          label="Community"
          note="Shared by other Tiddly users and not reviewed by Tiddly. Check a plugin before you turn it on."
        >
          {results?.length === 0 && <li className="py-2 text-sm text-muted-foreground">No plugins found.</li>}
          {results?.map((plugin) => (
            <PluginRow
              badge={plugin.hasJavascript && <Badge variant="outline">JavaScript</Badge>}
              description={plugin.description}
              disabled={installing !== null}
              key={plugin.slug}
              name={plugin.name}
              onInstall={() => install(plugin.slug, () => registryInstall(plugin.slug))}
              version={plugin.latestVersion}
            />
          ))}
        </TrustSection>
      </DialogContent>
    </Dialog>
  );
};

export default RegistryDialog;
