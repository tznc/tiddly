import { BookOpenIcon, PaletteIcon, PuzzleIcon, SlidersHorizontalIcon, SparklesIcon, UserIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { AiSettings } from "./AiSettings";
import AppearanceSettings from "./AppearanceSettings";
import { Badge } from "./components/badge";
import { Button } from "./components/button";
import { Card, CardContent } from "./components/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./components/dialog";
import { Switch } from "./components/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./components/tooltip";
import { BabelSettingsSection } from "./BabelSettingsSection";
import {
  exportPlugin,
  getMarkdownStorage,
  listPlugins,
  type MarkdownStorageState,
  pluginBootState,
  type PluginList,
  setMarkdownStorage,
  setPluginDisabled,
} from "./lib/api";
import { importFiles, readTiddlers } from "./file-import";
import ImportDialog from "./ImportDialog";
import {
  isFeatureAvailable,
  isFeatureEnabled,
  PREVIEW_FEATURES,
  type PreviewFeatureId,
  setFeatureEnabled,
} from "./lib/feature-flags";
import PluginReviewDialog from "./PluginReviewDialog";
import { PluginScanStatus } from "./PluginScan";
import PublishPluginDialog from "./PublishPluginDialog";
import { RequiresPlugin } from "./RequiresPlugin";
import RegistryDialog from "./RegistryDialog";
import { AccountSettings } from "./sync/AccountSettings";
import { supabase } from "./sync/auth";
import { FIRST_PARTY_PLUGINS, pluginTitle } from "./wiki/plugins/registry";

interface PluginRow {
  title: string;
  name: string;
  description: string;
  /** Set on preview plugins: their switch turns the feature preview on or off on this device. */
  preview?: PreviewFeatureId;
  /** Built-in plugins link to their reference page in the web docs. */
  docsUrl?: string;
}

export interface ConvertedNotes {
  converted: number;
  kept: number;
}

interface SettingsDialogProps {
  open: boolean;
  /** The tab to show when the dialog opens; the first one by default. */
  tab?: string;
  onOpenChange: (open: boolean) => void;
  /** Called with the new disabled set after a toggle; the wiki must reload to apply it. */
  onPluginsChanged: (disabled: string[]) => void;
  /** Called after the Markdown storage setting changes, so the open wiki can pick it up. */
  onStorageChanged: () => void;
  /** Converts the open wiki's existing wikitext notes to Markdown where they look the same. */
  onConvertExisting: () => Promise<ConvertedNotes>;
  onOpenAdvanced: () => void;
  /** Called after a setting is saved as a wiki tiddler, so the wiki can sync it. */
  onWikiChanged: () => void;
}

const previewOf = new Map<string, PreviewFeatureId>(
  PREVIEW_FEATURES.flatMap((feature) => feature.plugins.map((slug) => [pluginTitle(slug), feature.id] as const)),
);

/** Built-in plugin packs, plus collab: its widgets are not a pack but follow the same switch. */
const firstPartyRows: PluginRow[] = [
  ...FIRST_PARTY_PLUGINS,
  { slug: "tiddly-collab", name: "Collaboration", description: "Share button, presence and editing notices." },
].map((plugin) => ({
  title: pluginTitle(plugin.slug),
  name: plugin.name,
  description: plugin.description,
  preview: previewOf.get(pluginTitle(plugin.slug)),
  docsUrl: `https://tiddly.app/docs/reference/plugins/${plugin.slug}/`,
}));

/** User plugins and languages, plus themes still waiting for review; approved themes live in Appearance. */
const installedRows = (list: PluginList, unapproved: Set<string>): PluginRow[] => {
  const firstParty = new Set(firstPartyRows.map((row) => row.title));
  return list.installed
    .filter(
      (plugin) => (plugin.pluginType !== "theme" || unapproved.has(plugin.title)) && !firstParty.has(plugin.title),
    )
    .map((plugin) => ({
      title: plugin.title,
      name: plugin.name ?? plugin.title,
      description: plugin.description ?? plugin.title,
    }));
};

const SettingsDialog = ({
  open,
  tab = supabase ? "account" : "plugins",
  onOpenChange,
  onPluginsChanged,
  onStorageChanged,
  onConvertExisting,
  onOpenAdvanced,
  onWikiChanged,
}: SettingsDialogProps) => {
  // A browser has no wiki folder, no shell and no plugin catalog.
  const isWeb = import.meta.env.MODE === "web";
  const [list, setList] = useState<PluginList | null>(null);
  const [storage, setStorage] = useState<MarkdownStorageState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [unapproved, setUnapproved] = useState<Set<string>>(new Set());
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [publishing, setPublishing] = useState<string | null>(null);
  const [adding, setAdding] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [current, setCurrent] = useState(tab);
  useEffect(() => {
    if (open) setCurrent(tab);
  }, [open, tab]);

  const load = () =>
    Promise.all([listPlugins(), pluginBootState()]).then(([next, boot]) => {
      setList(next);
      setUnapproved(new Set(boot.pending));
      return next;
    });

  useEffect(() => {
    if (!open) return;
    setError(null);
    load().catch((err) => setError(String(err)));
    if (isWeb) return;
    getMarkdownStorage()
      .then(setStorage)
      .catch((err) => setError(String(err)));
  }, [open, isWeb]);

  const [conversion, setConversion] = useState<string | null>(null);

  const convertExisting = async () => {
    setPending(MARKDOWN_STORAGE_ID);
    setError(null);
    setConversion(null);
    try {
      setConversion(conversionSummary(await onConvertExisting()));
    } catch (err) {
      setError(String(err));
    } finally {
      setPending(null);
    }
  };

  const toggleStorage = async (enabled: boolean) => {
    setPending(MARKDOWN_STORAGE_ID);
    setError(null);
    try {
      setStorage(await setMarkdownStorage(enabled));
      onStorageChanged();
    } catch (err) {
      setError(String(err));
    } finally {
      setPending(null);
    }
  };

  const toggle = async (title: string, enabled: boolean) => {
    setPending(title);
    setError(null);
    try {
      const preview = previewOf.get(title);
      if (preview) setFeatureEnabled(preview, enabled);
      // A preview plugin switched on must also be on in the wiki's own settings.
      if (!preview || (enabled && list?.disabled.includes(title))) await setPluginDisabled(title, !enabled);
      const next = await load();
      onPluginsChanged(next.disabled);
    } catch (err) {
      setError(String(err));
    } finally {
      setPending(null);
    }
  };

  const pickFile = async (file: File) => {
    setError(null);
    try {
      const tiddlers = await readTiddlers(file);
      if (!tiddlers.some((fields) => fields["plugin-type"])) throw new Error(`${file.name} has no plugin in it.`);
      setAdding(file);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const addPlugin = async (file: File) => {
    setAdding(null);
    try {
      const { imported, errors } = await importFiles([file]);
      if (errors.length > 0) throw new Error(errors[0].message);
      onWikiChanged();
      await load();
      const { pending: waiting } = await pluginBootState();
      setReviewing(imported.find((title) => waiting.includes(title)) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const disabled = new Set(list?.disabled ?? []);
  const userRows = list ? installedRows(list, unapproved) : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(80vh,640px)] gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <Tabs
          orientation="vertical"
          value={current}
          onValueChange={setCurrent}
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-0 sm:flex-row"
        >
          <aside className="flex shrink-0 flex-col gap-3 border-b border-border bg-muted/50 p-3 sm:w-48 sm:border-r sm:border-b-0">
            <DialogTitle className="px-2 pt-1 text-sm">Settings</DialogTitle>
            <DialogDescription className="sr-only">Settings for this wiki.</DialogDescription>
            <TabsList className="w-full items-stretch gap-0.5 bg-transparent p-0 max-sm:flex-row! max-sm:flex-wrap max-sm:justify-start">
              {supabase && (
                <SettingsTab value="account" icon={<UserIcon />}>
                  Account
                </SettingsTab>
              )}
              <SettingsTab value="plugins" icon={<PuzzleIcon />}>
                Plugins
              </SettingsTab>
              {!isWeb && (
                <SettingsTab value="behaviour" icon={<SlidersHorizontalIcon />}>
                  Behaviour
                </SettingsTab>
              )}
              <SettingsTab value="appearance" icon={<PaletteIcon />}>
                Appearance
              </SettingsTab>
              <SettingsTab value="ai" icon={<SparklesIcon />}>
                AI
              </SettingsTab>
            </TabsList>
          </aside>
          <TabsContent value="plugins" className={paneClass}>
            <PaneHeader
              title="Plugins"
              description="Turn plugins on or off for this wiki. The wiki reloads to apply a change."
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" className="max-sm:min-h-11" onClick={() => fileInput.current?.click()}>
                Add from file
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept=".json,.tid"
                aria-label="Add from file"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  // The same file can be picked again after it was fixed.
                  event.target.value = "";
                  if (file) void pickFile(file);
                }}
              />
              {!isWeb && (
                <Button variant="outline" onClick={() => setBrowsing(true)}>
                  Browse plugins
                </Button>
              )}
            </div>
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
                unapproved={unapproved}
                onReview={setReviewing}
                onExport={(title) => {
                  exportPlugin(title).catch((err) => setError(String(err)));
                }}
                onPublish={isWeb ? undefined : setPublishing}
              />
            )}
            <div className="flex justify-end">
              <Button variant="outline" className="max-sm:min-h-11" onClick={onOpenAdvanced}>
                Advanced settings
              </Button>
            </div>
          </TabsContent>
          <TabsContent value="behaviour" className={paneClass}>
            <PaneHeader title="Behaviour" description="How this wiki stores notes and what this device may run." />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <StorageSection
              storage={storage}
              busy={!storage || pending !== null}
              onToggle={toggleStorage}
              conversion={conversion}
              onConvert={convertExisting}
            />
            {/* Running code is part of Org-mode. */}
            {isFeatureEnabled("org") && !disabled.has(pluginTitle("tiddly-org")) && (
              <BabelSettingsSection open={open} onError={setError} />
            )}
          </TabsContent>
          <TabsContent value="appearance" className={paneClass}>
            <PaneHeader title="Appearance" description="Choose the theme for this wiki and the app around it." />
            <AppearanceSettings onWikiChanged={onWikiChanged} />
          </TabsContent>
          <TabsContent value="ai" className={paneClass}>
            <PaneHeader title="AI" description="Tiddly AI hosted models, or your own API keys." />
            {open && current === "ai" && <AiSettings />}
          </TabsContent>
          <TabsContent value="account" className={paneClass}>
            <PaneHeader title="Account" description="Your Tiddly account and its cloud wikis." />
            <AccountSettings onLeave={() => onOpenChange(false)} />
          </TabsContent>
        </Tabs>
        <RegistryDialog
          open={browsing}
          onOpenChange={setBrowsing}
          disabledPlugins={list?.disabled ?? []}
          onEnable={(title) => toggle(title, true)}
          onInstalled={(title) => {
            load()
              .then(() => setReviewing(title))
              .catch((err) => setError(String(err)));
          }}
        />
        <ImportDialog
          paths={adding && [adding.name]}
          onClose={() => setAdding(null)}
          onImport={() => adding && void addPlugin(adding)}
        />
        <PublishPluginDialog title={publishing} onDone={() => setPublishing(null)} />
        <PluginReviewDialog
          title={reviewing}
          onClose={() => setReviewing(null)}
          onApproved={() => {
            load()
              .then((next) => onPluginsChanged(next.disabled))
              .catch((err) => setError(String(err)));
          }}
        />
      </DialogContent>
    </Dialog>
  );
};

const paneClass = "flex min-h-0 min-w-0 flex-col gap-4 overflow-y-auto p-4 sm:p-6";

interface SettingsTabProps {
  value: string;
  icon: ReactNode;
  children: ReactNode;
}

const SettingsTab = ({ value, icon, children }: SettingsTabProps) => (
  <TabsTrigger
    value={value}
    className="h-auto flex-none justify-start gap-2 px-2 py-1.5 max-sm:min-h-11 max-sm:w-auto! data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-primary dark:data-[state=active]:text-primary-foreground"
  >
    {icon}
    {children}
  </TabsTrigger>
);

const PaneHeader = ({ title, description }: { title: string; description: string }) => (
  <header className="flex flex-col gap-1 pr-8">
    <h2 className="font-[family-name:var(--font-display)] text-base font-medium">{title}</h2>
    <p className="text-sm text-muted-foreground">{description}</p>
  </header>
);

const MARKDOWN_STORAGE_ID = "markdown-storage";

const notes = (count: number) => `${count} note${count === 1 ? "" : "s"}`;

const conversionSummary = ({ converted, kept }: ConvertedNotes) =>
  `Converted ${notes(converted)}.` +
  (kept > 0
    ? ` ${notes(kept)} ${kept === 1 ? "stays a .tid file" : "stay .tid files"} because Markdown would change how ${kept === 1 ? "it looks" : "they look"}.`
    : "");

interface StorageSectionProps {
  storage: MarkdownStorageState | null;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  conversion: string | null;
  onConvert: () => void;
}

const StorageSection = ({ storage, busy, onToggle, conversion, onConvert }: StorageSectionProps) => {
  const id = useId();
  const unsupported = storage !== null && !storage.supported;
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Storage</h3>
      <div className="flex items-center justify-between gap-4 py-2">
        <div className="min-w-0">
          <label htmlFor={id} className="text-sm font-medium">
            Store notes as Markdown
          </label>
          <RequiresPlugin slug="tiddly-editor" />
          <p className="text-xs text-muted-foreground">
            {unsupported
              ? "This folder is an Obsidian vault or Logseq graph, so notes are always Markdown."
              : "Saves a note as a .md file when Markdown can show it exactly as it looks now. Other notes stay .tid files. Notes change format the next time you save them."}
          </p>
        </div>
        <Switch id={id} checked={storage?.enabled ?? false} disabled={busy || unsupported} onCheckedChange={onToggle} />
      </div>
      {storage?.enabled && (
        <div className="flex items-center justify-between gap-4 py-2">
          <div className="min-w-0">
            <p className="text-sm font-medium">Existing notes</p>
            <p className="text-xs text-muted-foreground">
              Notes saved before this was on stay .tid files until you edit them. Convert them now to save each one as
              Markdown where it looks the same.
            </p>
            {conversion && (
              <p role="status" className="mt-1 text-xs">
                {conversion}
              </p>
            )}
          </div>
          <Button variant="outline" size="sm" disabled={busy} onClick={onConvert}>
            Convert existing notes
          </Button>
        </div>
      )}
    </section>
  );
};

interface PluginSectionProps {
  heading: string;
  rows: PluginRow[];
  disabled: Set<string>;
  pending: string | null;
  loading: boolean;
  onToggle: (title: string, enabled: boolean) => void;
  /** Packs whose current content is not approved: they show a Review button, not a switch. */
  unapproved?: Set<string>;
  onReview?: (title: string) => void;
  /** Installed packs can be saved as a `.json` file to share. */
  onExport?: (title: string) => void;
  /** User plugins ($:/plugins/user/*) can be published to the registry. */
  onPublish?: (title: string) => void;
}

const PluginSection = ({
  heading,
  rows,
  disabled,
  pending,
  loading,
  onToggle,
  unapproved,
  onReview,
  onExport,
  onPublish,
}: PluginSectionProps) => (
  <section className="flex flex-col gap-1">
    <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{heading}</h3>
    <TooltipProvider>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {rows.map((row) => (
          <PluginRowItem
            key={row.title}
            row={row}
            enabled={!disabled.has(row.title) && (!row.preview || isFeatureEnabled(row.preview))}
            busy={loading || pending !== null}
            onToggle={onToggle}
            onReview={unapproved?.has(row.title) ? onReview : undefined}
            onExport={onExport}
            onPublish={row.title.startsWith("$:/plugins/user/") ? onPublish : undefined}
          />
        ))}
      </ul>
    </TooltipProvider>
  </section>
);

interface PluginRowItemProps {
  row: PluginRow;
  enabled: boolean;
  busy: boolean;
  onToggle: (title: string, enabled: boolean) => void;
  /** Set when the pack needs review before it can load. */
  onReview?: (title: string) => void;
  onExport?: (title: string) => void;
  onPublish?: (title: string) => void;
}

const PluginRowItem = ({ row, enabled, busy, onToggle, onReview, onExport, onPublish }: PluginRowItemProps) => {
  const id = useId();
  const desktopOnly = row.preview !== undefined && !isFeatureAvailable(row.preview);
  return (
    <li>
      <Card size="sm" className="h-full">
        <CardContent className="flex flex-1 justify-between gap-3">
          <div className="min-w-0">
            <label htmlFor={id} className="text-sm font-medium">
              {row.name}
            </label>
            {row.preview && (
              <Badge variant="secondary" className="ml-2">
                Preview
              </Badge>
            )}
            {desktopOnly && (
              <Badge variant="outline" className="ml-2">
                Desktop only
              </Badge>
            )}
            <p className="text-xs text-muted-foreground">{row.description}</p>
            {onReview && <PluginScanStatus title={row.title} />}
          </div>
          <div className="flex shrink-0 flex-col items-end justify-between gap-2">
            <div className="flex items-center gap-1">
              {row.docsUrl && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button size="icon" variant="ghost" asChild>
                      <a href={row.docsUrl} target="_blank" rel="noreferrer" aria-label={`${row.name} docs`}>
                        <BookOpenIcon />
                      </a>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Open {row.name} docs</TooltipContent>
                </Tooltip>
              )}
              {onPublish && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Publish ${row.name}`}
                  onClick={() => onPublish(row.title)}
                >
                  Publish
                </Button>
              )}
              {onExport && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="max-sm:min-h-11"
                  aria-label={`Export ${row.name}`}
                  onClick={() => onExport(row.title)}
                >
                  Export
                </Button>
              )}
            </div>
            {onReview ? (
              <Button
                size="sm"
                variant="outline"
                className="max-sm:min-h-11"
                aria-label={`Review ${row.name}`}
                disabled={busy}
                onClick={() => onReview(row.title)}
              >
                Review
              </Button>
            ) : (
              <Switch
                id={id}
                size="sm"
                checked={enabled}
                disabled={busy || desktopOnly}
                onCheckedChange={(checked) => onToggle(row.title, checked)}
              />
            )}
          </div>
        </CardContent>
      </Card>
    </li>
  );
};

export default SettingsDialog;
