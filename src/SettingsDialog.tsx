import { PaletteIcon, PuzzleIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";

import AppearanceSettings from "./AppearanceSettings";
import { Button } from "./components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./components/dialog";
import { Switch } from "./components/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/tabs";
import { listPlugins, type PluginList, setPluginDisabled } from "./lib/api";
import { FIRST_PARTY_PLUGINS, pluginTitle } from "./wiki/plugins/registry";

interface PluginRow {
  title: string;
  name: string;
  description: string;
  required: boolean;
}

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the new disabled set after a toggle; the wiki must reload to apply it. */
  onPluginsChanged: (disabled: string[]) => void;
  onOpenAdvanced: () => void;
  /** Called after a setting is saved as a wiki tiddler, so the wiki can sync it. */
  onWikiChanged: () => void;
}

const firstPartyRows: PluginRow[] = FIRST_PARTY_PLUGINS.map((plugin) => ({
  title: pluginTitle(plugin.slug),
  name: plugin.name,
  description: plugin.description,
  required: plugin.required ?? false,
}));

const installedRows = (list: PluginList): PluginRow[] => {
  const firstParty = new Set(firstPartyRows.map((row) => row.title));
  return list.installed
    .filter(
      (plugin) =>
        plugin.pluginType === "plugin" && !firstParty.has(plugin.title),
    )
    .map((plugin) => ({
      title: plugin.title,
      name: plugin.name ?? plugin.title,
      description: plugin.description ?? plugin.title,
      required: false,
    }));
};

const SettingsDialog = ({
  open,
  onOpenChange,
  onPluginsChanged,
  onOpenAdvanced,
  onWikiChanged,
}: SettingsDialogProps) => {
  const [list, setList] = useState<PluginList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    listPlugins()
      .then(setList)
      .catch((err) => setError(String(err)));
  }, [open]);

  const toggle = async (title: string, enabled: boolean) => {
    setPending(title);
    setError(null);
    try {
      await setPluginDisabled(title, !enabled);
      const next = await listPlugins();
      setList(next);
      onPluginsChanged(next.disabled);
    } catch (err) {
      setError(String(err));
    } finally {
      setPending(null);
    }
  };

  const disabled = new Set(list?.disabled ?? []);
  const userRows = list ? installedRows(list) : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(80vh,640px)] gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <Tabs
          orientation="vertical"
          defaultValue="plugins"
          className="flex min-h-0 flex-1 flex-row gap-0"
        >
          <aside className="flex w-48 shrink-0 flex-col gap-3 border-r border-border bg-muted/50 p-3">
            <DialogTitle className="px-2 pt-1 text-sm">Settings</DialogTitle>
            <DialogDescription className="sr-only">
              Settings for this wiki.
            </DialogDescription>
            <TabsList className="w-full items-stretch gap-0.5 bg-transparent p-0">
              <SettingsTab value="plugins" icon={<PuzzleIcon />}>
                Plugins
              </SettingsTab>
              <SettingsTab value="appearance" icon={<PaletteIcon />}>
                Appearance
              </SettingsTab>
            </TabsList>
          </aside>
          <TabsContent value="plugins" className={paneClass}>
            <PaneHeader
              title="Plugins"
              description="Turn plugins on or off for this wiki. The wiki reloads to apply a change."
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <PluginSection
              heading="Built-in plugins"
              rows={firstPartyRows}
              disabled={disabled}
              pending={pending}
              loading={!list}
              onToggle={toggle}
            />
            {userRows.length > 0 && (
              <PluginSection
                heading="Installed plugins"
                rows={userRows}
                disabled={disabled}
                pending={pending}
                loading={false}
                onToggle={toggle}
              />
            )}
            <div className="flex justify-end">
              <Button variant="outline" onClick={onOpenAdvanced}>
                Advanced settings
              </Button>
            </div>
          </TabsContent>
          <TabsContent value="appearance" className={paneClass}>
            <PaneHeader
              title="Appearance"
              description="Choose the theme for this wiki and the app around it."
            />
            <AppearanceSettings onWikiChanged={onWikiChanged} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
};

const paneClass = "flex min-h-0 min-w-0 flex-col gap-4 overflow-y-auto p-6";

interface SettingsTabProps {
  value: string;
  icon: ReactNode;
  children: ReactNode;
}

const SettingsTab = ({ value, icon, children }: SettingsTabProps) => (
  <TabsTrigger
    value={value}
    className="h-auto flex-none justify-start gap-2 px-2 py-1.5 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-primary dark:data-[state=active]:text-primary-foreground"
  >
    {icon}
    {children}
  </TabsTrigger>
);

const PaneHeader = ({
  title,
  description,
}: {
  title: string;
  description: string;
}) => (
  <header className="flex flex-col gap-1 pr-8">
    <h2 className="text-base font-semibold">{title}</h2>
    <p className="text-sm text-muted-foreground">{description}</p>
  </header>
);

interface PluginSectionProps {
  heading: string;
  rows: PluginRow[];
  disabled: Set<string>;
  pending: string | null;
  loading: boolean;
  onToggle: (title: string, enabled: boolean) => void;
}

const PluginSection = ({
  heading,
  rows,
  disabled,
  pending,
  loading,
  onToggle,
}: PluginSectionProps) => (
  <section className="flex flex-col gap-1">
    <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
      {heading}
    </h3>
    <ul className="flex flex-col divide-y divide-border">
      {rows.map((row) => (
        <PluginRowItem
          key={row.title}
          row={row}
          enabled={!disabled.has(row.title)}
          busy={loading || pending !== null}
          onToggle={onToggle}
        />
      ))}
    </ul>
  </section>
);

interface PluginRowItemProps {
  row: PluginRow;
  enabled: boolean;
  busy: boolean;
  onToggle: (title: string, enabled: boolean) => void;
}

const PluginRowItem = ({
  row,
  enabled,
  busy,
  onToggle,
}: PluginRowItemProps) => {
  const id = useId();
  return (
    <li className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium">
          {row.name}
        </label>
        <p className="text-xs text-muted-foreground">
          {row.required ? `${row.description} Required.` : row.description}
        </p>
      </div>
      <Switch
        id={id}
        checked={enabled}
        disabled={row.required || busy}
        onCheckedChange={(checked) => onToggle(row.title, checked)}
      />
    </li>
  );
};

export default SettingsDialog;
