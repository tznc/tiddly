import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { type BuildOptions, build as esbuildRawBuild } from "esbuild";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import autoprefixer from "autoprefixer";
import { type Plugin, transformWithEsbuild } from "vite";
import { themeCss } from "../themes/css";
import { flattenGroupHas } from "./flatten-group-has";
import { COLOR_SCHEMES_FIELD, STYLE_TAG, TIDDLY_THEME } from "../themes/contract";
import { FIRST_PARTY_THEMES, TIDDLYWIKI_PALETTE } from "../themes/first-party";
import { FIRST_PARTY_PLUGINS } from "../wiki/plugins/registry";
import { foldIntoPluginPacks } from "./first-party-packs";
import { excalidrawBundlePlugin } from "./excalidraw-bundle";
import { orgaPatch } from "./orga-patch";
import { uniqueReactIds } from "./react-ids";
import { sharedReact, sharedReactEntry, SHARED_REACT_TITLE } from "./shared-react";
import { inlineFontsourceCss } from "./font-faces";

// TIDDLY_MINIFY_WIKI=1 minifies every bundle. The site build (web/plugins/app-shell.ts)
// sets it, since Cloudflare Pages serves files up to 25 MiB, and so does `vite build` for the
// app. Set it to 0 for a readable release build.
const minifyWiki = () => process.env.TIDDLY_MINIFY_WIKI === "1";

const esbuildBuild = <T extends BuildOptions>(options: T) =>
  esbuildRawBuild({
    ...options,
    minify: options.minify || minifyWiki(),
    // Only a CommonJS bundle is a wiki module, which can require the shared React.
    plugins: [
      uniqueReactIds(idPrefix(options)),
      ...(options.format === "cjs" ? [sharedReact] : []),
      ...(options.plugins ?? []),
    ],
  });

// The entry's path, which no other bundle has.
const idPrefix = ({ entryPoints }: BuildOptions) =>
  path.relative(process.cwd(), String(Array.isArray(entryPoints) ? entryPoints[0] : "")).replace(/\W+/g, "-");

const execFileAsync = promisify(execFile);

type TiddlerHeader = {
  title: string;
  type: string;
  moduleType: string;
  toHeader: () => string;
};

const TiddlerBuilder = {
  toHeader() {
    return `title: ${this.title}\ntype: ${this.type}\nmodule-type: ${this.moduleType}`;
  },
};

const ADAPTOR_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tauri-shim/tauri-syncadaptor.js",
  type: "application/javascript",
  moduleType: "syncadaptor",
  ...TiddlerBuilder,
};

const SHELL_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-shell/widgets",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const SHARED_REACT_TIDDLER: TiddlerHeader = {
  title: SHARED_REACT_TITLE,
  type: ADAPTOR_TIDDLER.type,
  moduleType: "library",
  ...TiddlerBuilder,
};

/** Every lucide icon by name, for icons that plugins name in a field. A library module, so it loads on first use. */
const LUCIDE_ICONS_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-shell/lucide-icons.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "library",
  ...TiddlerBuilder,
};

const TRASH_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-trash/trash.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const INBOX_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-inbox/inbox.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const ALL_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-all/all.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const GRAPH_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-graph/graph.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const DASHBOARD_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-dashboard/dashboard.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const CALENDAR_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-calendar/calendar.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const JOURNAL_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-journal/journal.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const CMDK_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-cmdk/cmdk.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const TAG_EDITOR_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-tag-editor/tag-editor.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const REMINDERS_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-reminders/reminders.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const HISTORY_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-history/history.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const DOCS_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-docs/docs.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const COLLAB_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-collab/collab.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const SRS_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-srs/review.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

// Outside the tiddly-srs pack: notes keep their cloze words while the Flashcards preview is off.
const SRS_CLOZE_RULE_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tauri-shim/cloze-rule.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "wikirule",
  ...TiddlerBuilder,
};

const SRS_CLOZE_MARKDOWN_TIDDLER: TiddlerHeader = {
  ...SRS_CLOZE_RULE_TIDDLER,
  title: "$:/plugins/tauri-shim/cloze-markdown.js",
  moduleType: "startup",
};

const BABEL_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-org/babel.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "startup",
  ...TiddlerBuilder,
};

const BABEL_RULE_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-org/babel-rule.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "wikirule",
  ...TiddlerBuilder,
};

const CITE_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-cite/cite.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const CITE_RULE_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-cite/cite-rule.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "wikirule",
  ...TiddlerBuilder,
};

const ORG_MACRO_RULE_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-org/macro-rule.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "wikirule",
  ...TiddlerBuilder,
};

const ORG_MACRO_WIDGET_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-org/macro-widget.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const CITE_BIBLIOGRAPHY_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-cite/bibliography.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const CITE_SETTINGS_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-cite/settings.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "startup",
  ...TiddlerBuilder,
};

const CITE_STARTUP_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-cite/startup.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "startup",
  ...TiddlerBuilder,
};

const BULLETS_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-bullets/bullets.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const ZETTELKASTEN_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-zettelkasten/zettelkasten.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const ORG_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-org/org.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const ORG_PARSER_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-org/org-parser.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "parser",
  ...TiddlerBuilder,
};

const ORG_EDITOR_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-org/org-editor.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const TREE_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-tree/tree.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

/** The UI kit plugins require: React, a mount helper and the shadcn components. */
const UI_KIT_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-ui/kit.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "library",
  ...TiddlerBuilder,
};

const BROWSER_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-browser/browser.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const CANVAS_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-canvas/canvas.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

/** Excalidraw + React: a library module, so it only runs when a drawing first renders. */
const EXCALIDRAW_LIB_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-excalidraw/editor.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "library",
  ...TiddlerBuilder,
};

const PDF_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-pdf/viewer.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const EXCALIDRAW_WIDGET_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-excalidraw/excalidraw.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const PDF_SNAPSHOT_GC_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-pdf/snapshot-gc.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "startup",
  ...TiddlerBuilder,
};

const PDFLIB_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-pdf/pdf-lib.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "library",
  ...TiddlerBuilder,
};

const PDFJS_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-pdf/pdfjs.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "library",
  ...TiddlerBuilder,
};

const EXCALIDRAW_PARSER_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-excalidraw/parser.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "parser",
  ...TiddlerBuilder,
};

const WORKFLOWS_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-workflows/workflows.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const WORKSHOP_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-workshop/workshop.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const WORKSHOP_FRAME_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-app-workshop/frame.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "startup",
  ...TiddlerBuilder,
};

const buildDir = path.dirname(fileURLToPath(import.meta.url));
const defaultOutputDir = path.join(buildDir, "..", "..", "public", "wiki");
const templateDir = path.join(buildDir, "..", "wiki", "template");
const generatedTemplateDir = path.join(buildDir, "..", "wiki", ".generated", "template");
const adaptorSourceFile = path.join(buildDir, "..", "wiki", "template-src", "tauri-syncadaptor.ts");
const shellSourceFile = path.join(buildDir, "..", "wiki", "template-src", "tiddly-shell.tsx");
const siteTitleMarkSourceFile = path.join(buildDir, "..", "wiki", "site-title-mark.ts");
const trashSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-trash", "index.ts");
const inboxSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-inbox", "index.ts");
const allSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-all");
const allSourceFile = path.join(allSourceDir, "index.ts");
const graphSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-graph", "index.ts");
const dashboardSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-dashboard");
const calendarSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-calendar");
const calendarSourceFile = path.join(calendarSourceDir, "index.tsx");
const zettelkastenSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-zettelkasten", "index.ts");
const orgSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-org");
const workflowsSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-workflows", "index.ts");
const shellHomeSourceFile = path.join(buildDir, "..", "wiki", "template-src", "shell-home.ts");
const trashCoreSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-trash", "trash-core.ts");
const sharedUtilsSourceFile = path.join(buildDir, "..", "wiki", "plugins", "shared-utils.ts");
const unwrittenNoteSourceFile = path.join(buildDir, "..", "wiki", "plugins", "unwritten-note.ts");
const journalSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-journal");
const cmdkSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-cmdk");
const remindersSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-reminders");
const bulletsSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-bullets", "index.tsx");
const treeSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-tree");
const boardSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-board");
const browserSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-browser");
const canvasSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-canvas");
const excalidrawSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-excalidraw");
const pdfSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-pdf");
const pdfjsWorkerFile = path.join(
  buildDir,
  "..",
  "..",
  "node_modules",
  "pdfjs-dist",
  "legacy",
  "build",
  "pdf.worker.mjs",
);
const editorSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-editor");
const uiComponentsSourceDir = path.join(buildDir, "..", "wiki", "plugins", "components");
const uiLibSourceDir = path.join(buildDir, "..", "wiki", "plugins", "lib");
// The app's shadcn components: the plugin kit (plugins/components/ui) re-exports them.
const shellComponentsSourceDir = path.join(buildDir, "..", "components");
const cmdkSourceFile = path.join(cmdkSourceDir, "index.tsx");
const tagEditorSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-tag-editor");
const tagEditorSourceFile = path.join(tagEditorSourceDir, "index.tsx");
const remindersSourceFile = path.join(remindersSourceDir, "index.tsx");
const historySourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-history");
const historySourceFile = path.join(historySourceDir, "index.tsx");
const collabSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-collab");
const collabSourceFile = path.join(collabSourceDir, "index.tsx");
const docsSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-docs");
const docsSourceFile = path.join(docsSourceDir, "index.tsx");
const srsSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-srs");
const srsSourceFile = path.join(srsSourceDir, "index.tsx");
const srsClozeRuleSourceFile = path.join(srsSourceDir, "cloze-rule.ts");
const srsClozeMarkdownSourceFile = path.join(srsSourceDir, "cloze-markdown.ts");
const babelSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-org");
const treeSourceFile = path.join(treeSourceDir, "index.tsx");
const uiKitSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-ui");
const workshopSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-workshop");
const citeSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-cite");
const sharedPluginSourceFile = path.join(buildDir, "..", "wiki", "plugins", "shared-tags.ts");
const pluginRegistrySourceFile = path.join(buildDir, "..", "wiki", "plugins", "registry.ts");
const firstPartyThemesSourceDir = path.join(buildDir, "..", "themes");
const themeSourceDir = path.join(buildDir, "..", "wiki", "template-src", "themes", "tiddly-theme");
const layoutSourceDir = path.join(buildDir, "..", "wiki", "template-src", "layout");
const tailwindConfigPath = path.join(buildDir, "..", "..", "tailwind.config.cjs");
const tiddlersDir = path.join(generatedTemplateDir, "tiddlers");
const generatedAdaptorTid = path.join(tiddlersDir, "tauri-syncadaptor.tid");
const generatedSharedReactTid = path.join(tiddlersDir, "tauri-shim-react.tid");
const noteLinksSourceFile = path.join(buildDir, "..", "wiki", "template-src", "note-links.ts");
const noteMenuSourceFile = path.join(buildDir, "..", "wiki", "template-src", "note-menu.ts");
const headerFitSourceFile = path.join(buildDir, "..", "wiki", "template-src", "header-fit.ts");
const noteWindowSourceFile = path.join(buildDir, "..", "wiki", "template-src", "note-window.ts");
const generatedShellTid = path.join(tiddlersDir, "tiddly-shell.tid");
const generatedLucideIconsTid = path.join(tiddlersDir, "tiddly-shell-lucide-icons.tid");
const generatedTrashTid = path.join(tiddlersDir, "tiddly-trash.tid");
const generatedInboxTid = path.join(tiddlersDir, "tiddly-inbox.tid");
const generatedAllTid = path.join(tiddlersDir, "tiddly-all.tid");
const generatedGraphTid = path.join(tiddlersDir, "tiddly-graph.tid");
const generatedDashboardTid = path.join(tiddlersDir, "tiddly-dashboard.tid");
const generatedCalendarTid = path.join(tiddlersDir, "tiddly-calendar.tid");
const generatedJournalTid = path.join(tiddlersDir, "tiddly-journal.tid");
const generatedWorkflowsTid = path.join(tiddlersDir, "tiddly-workflows.tid");
const generatedWorkshopTid = path.join(tiddlersDir, "tiddly-workshop.tid");
const generatedWorkshopFrameTid = path.join(tiddlersDir, "tiddly-workshop-frame.tid");
const generatedCmdkTid = path.join(tiddlersDir, "tiddly-cmdk.tid");
const generatedTagEditorTid = path.join(tiddlersDir, "tiddly-tag-editor.tid");
const generatedRemindersTid = path.join(tiddlersDir, "tiddly-reminders.tid");
const generatedHistoryTid = path.join(tiddlersDir, "tiddly-history.tid");
const generatedCollabTid = path.join(tiddlersDir, "tiddly-collab.tid");
const generatedDocsTid = path.join(tiddlersDir, "tiddly-docs.tid");
const generatedSrsTid = path.join(tiddlersDir, "tiddly-srs.tid");
const generatedSrsClozeRuleTid = path.join(tiddlersDir, "tiddly-srs-cloze-rule.tid");
const generatedSrsClozeMarkdownTid = path.join(tiddlersDir, "tiddly-srs-cloze-markdown.tid");
const generatedBabelTid = path.join(tiddlersDir, "tiddly-org-babel.tid");
const generatedBabelRuleTid = path.join(tiddlersDir, "tiddly-org-babel-rule.tid");
const generatedBulletsTid = path.join(tiddlersDir, "tiddly-bullets.tid");
const generatedCiteTid = path.join(tiddlersDir, "tiddly-cite.tid");
const generatedCiteRuleTid = path.join(tiddlersDir, "tiddly-cite-rule.tid");
const generatedCiteStartupTid = path.join(tiddlersDir, "tiddly-cite-startup.tid");
const generatedCiteSettingsTid = path.join(tiddlersDir, "tiddly-cite-settings.tid");
const generatedCiteBibliographyTid = path.join(tiddlersDir, "tiddly-cite-bibliography.tid");
const generatedOrgMacroRuleTid = path.join(tiddlersDir, "tiddly-org-macro-rule.tid");
const generatedOrgMacroWidgetTid = path.join(tiddlersDir, "tiddly-org-macro-widget.tid");
const generatedOrgMacroLibraryTid = path.join(tiddlersDir, "tiddly-org-macros.plugin.tid");
const generatedZettelkastenTid = path.join(tiddlersDir, "tiddly-zettelkasten.tid");
const generatedOrgTid = path.join(tiddlersDir, "tiddly-org.tid");
const generatedOrgParserTid = path.join(tiddlersDir, "tiddly-org-parser.tid");
const generatedOrgEditorTid = path.join(tiddlersDir, "tiddly-org-editor.tid");
const generatedTreeTid = path.join(tiddlersDir, "tiddly-tree.tid");
const generatedUiKitTid = path.join(tiddlersDir, "tiddly-ui-kit.tid");
const generatedBoardTid = path.join(tiddlersDir, "tiddly-board.tid");
const generatedBrowserTid = path.join(tiddlersDir, "tiddly-browser.tid");
const generatedCanvasTid = path.join(tiddlersDir, "tiddly-canvas.tid");
const generatedExcalidrawLibTid = path.join(tiddlersDir, "tiddly-excalidraw-editor.tid");
const generatedPdfTid = path.join(tiddlersDir, "tiddly-pdf.tid");
const generatedPdfSnapshotGcTid = path.join(tiddlersDir, "tiddly-pdf-snapshot-gc.tid");
const generatedPdfLibTid = path.join(tiddlersDir, "tiddly-pdf-pdf-lib.tid");
const generatedPdfjsTid = path.join(tiddlersDir, "tiddly-pdf-pdfjs.tid");
const generatedPdfWorkerTid = path.join(tiddlersDir, "tiddly-pdf-worker.tid");
const generatedExcalidrawWidgetTid = path.join(tiddlersDir, "tiddly-excalidraw-widget.tid");
const generatedExcalidrawParserTid = path.join(tiddlersDir, "tiddly-excalidraw-parser.tid");
const generatedLayoutTid = path.join(tiddlersDir, "tiddly-layout.tid");
const generatedThemeTid = path.join(tiddlersDir, "tiddly-theme.tid");
const generatedEditorTid = path.join(tiddlersDir, "tiddly-editor.tid");
const generatedEditorWidgetsTid = path.join(tiddlersDir, "tiddly-editor-widgets.tid");
const tiddlyWikiCli = path.join(buildDir, "..", "..", "node_modules", "tiddlywiki", "tiddlywiki.js");
const twSourceGlob = "**/*.{ts,tsx,js,jsx,css,tid}";

const watchTargets = [
  templateDir,
  adaptorSourceFile,
  shellSourceFile,
  noteLinksSourceFile,
  noteMenuSourceFile,
  headerFitSourceFile,
  noteWindowSourceFile,
  siteTitleMarkSourceFile,
  trashSourceFile,
  inboxSourceFile,
  allSourceDir,
  path.dirname(graphSourceFile),
  dashboardSourceDir,
  calendarSourceDir,
  zettelkastenSourceFile,
  orgSourceDir,
  workflowsSourceFile,
  path.join(buildDir, "..", "wiki", "template-src", "shell-scans.ts"),
  shellHomeSourceFile,
  trashCoreSourceFile,
  sharedUtilsSourceFile,
  journalSourceDir,
  unwrittenNoteSourceFile,
  cmdkSourceDir,
  tagEditorSourceDir,
  remindersSourceDir,
  historySourceDir,
  collabSourceDir,
  docsSourceDir,
  srsSourceDir,
  babelSourceDir,
  citeSourceDir,
  bulletsSourceFile,
  treeSourceDir,
  uiKitSourceDir,
  boardSourceDir,
  workshopSourceDir,
  browserSourceDir,
  canvasSourceDir,
  excalidrawSourceDir,
  pdfSourceDir,
  editorSourceDir,
  uiComponentsSourceDir,
  uiLibSourceDir,
  shellComponentsSourceDir,
  sharedPluginSourceFile,
  pluginRegistrySourceFile,
  firstPartyThemesSourceDir,
  themeSourceDir,
  layoutSourceDir,
  tailwindConfigPath,
];

const normalizePath = (value: string): string => path.resolve(value).replace(/\\/g, "/");
const normalizedWatchTargets = watchTargets.map(normalizePath);

const isWatchedPath = (filePath: string): boolean => {
  const normalizedFilePath = normalizePath(filePath);
  return normalizedWatchTargets.some(
    (target) => normalizedFilePath === target || normalizedFilePath.startsWith(`${target}/`),
  );
};

type PluginPackConfig = {
  sourceDir: string;
  outputTidPath: string;
  generatedJsTiddlers?: Array<{
    entryPoint: string;
    title: string;
    moduleType: string;
  }>;
  tailwindSources: string[];
  /** Ready-made tiddlers added to the pack as they are. */
  extraTiddlers?: Array<Record<string, string>>;
};

// The design system fonts (design/tokens.css), inlined so the offline app needs no font files.
const requireFromBuild = createRequire(import.meta.url);
const themeFontStylesheets = [
  "@fontsource-variable/figtree/index.css",
  "@fontsource-variable/gabarito/index.css",
  "@fontsource/dm-mono/400.css",
  "@fontsource/dm-mono/500.css",
];

function themeFontsTiddler(): Record<string, string> {
  return {
    title: "$:/plugins/tiddly-app-layout/fonts",
    type: "text/css",
    tags: "$:/tags/Stylesheet",
    text: themeFontStylesheets.map((sheet) => inlineFontsourceCss(requireFromBuild.resolve(sheet))).join("\n"),
  };
}

// First-party UI themes (src/themes); the theme-startup module selects one via html[data-tiddly-theme].
function firstPartyThemesTiddler(): Record<string, string> {
  return {
    title: "$:/themes/tiddly-theme/first-party-themes",
    type: "text/css",
    tags: "$:/tags/Stylesheet",
    text: themeCss(FIRST_PARTY_THEMES),
  };
}

// The colours of TiddlyWiki's own themes, which load without the Tiddly theme.
function tiddlyWikiPaletteTiddler(): Record<string, string> {
  return {
    title: "$:/plugins/tiddly-app-layout/tiddlywiki-palette",
    type: "text/css",
    tags: "$:/tags/Stylesheet",
    text: themeCss([TIDDLYWIKI_PALETTE]),
  };
}

// The Tiddly theme's styles; theme-startup maps the selected one to html[data-tiddly-theme].
function themeStyleTiddlers(): Record<string, string>[] {
  return TIDDLY_THEME.styles.map((style) => ({
    title: style.title,
    type: "text/css",
    tags: STYLE_TAG,
    caption: style.caption,
    description: style.description,
    text: "",
  }));
}

function assertThemeCssMeta(cssMetaPath: string, fields: Record<string, string>): void {
  const missing: string[] = [];
  if (!fields.title) missing.push("title");

  const tags = fields.tags ?? "";
  const hasStylesheetTag = tags.split(/\s+/).includes("$:/tags/Stylesheet");
  if (!hasStylesheetTag) missing.push("tags includes $:/tags/Stylesheet");

  if (fields.type !== "text/css") missing.push("type: text/css");

  if (missing.length > 0) {
    throw new Error(`[tiddlywiki-build] Invalid theme css meta at ${cssMetaPath}: missing ${missing.join(", ")}`);
  }
}

function parseMetaLines(metaText: string, fields: Record<string, string>): void {
  for (const line of metaText.split("\n")) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    if (!key) continue;
    fields[key] = line.slice(colon + 1).trim();
  }
}

async function compileCss(sourceCssPath: string, text: string, sourceGlobs: string[] = []): Promise<string> {
  const needsTailwindTransform =
    text.includes('@import "tailwindcss"') ||
    text.includes("@tailwind") ||
    text.includes("@apply") ||
    text.includes("@source") ||
    text.includes("@theme");
  if (!needsTailwindTransform) return text;

  const sourceCssDir = path.dirname(sourceCssPath);
  const sourceDirectives = sourceGlobs
    .map((source) => path.relative(sourceCssDir, source))
    .map((source) => source.replace(/\\/g, "/"))
    .map((source) => (source.startsWith(".") ? source : `./${source}`))
    .filter((source) => source.length > 0)
    .map((source) => `@source "${source}";`)
    .join("\n");
  const cssInput = sourceDirectives ? `${sourceDirectives}\n${text}` : text;

  const result = await postcss([tailwindcss(), autoprefixer(), flattenGroupHas]).process(cssInput, {
    from: sourceCssPath,
    map: false,
  });
  return result.css.replace(new RegExp(String.raw`/\*# sourceMappingURL=.*?\*/\s*$`), "");
}

async function generatePluginPack(config: PluginPackConfig): Promise<void> {
  const pluginInfo = JSON.parse(await fs.readFile(path.join(config.sourceDir, "plugin.info"), "utf8")) as Record<
    string,
    string | string[]
  >;
  const tiddlersSourceDir = path.join(config.sourceDir, "tiddlers");
  const entries = (await fs.readdir(tiddlersSourceDir)).sort((a, b) => a.localeCompare(b));
  const cssFiles = entries.filter((entry) => entry.endsWith(".css")).sort((a, b) => a.localeCompare(b));
  const tidFiles = entries.filter((entry) => entry.endsWith(".tid")).sort((a, b) => a.localeCompare(b));

  const tiddlers: Record<string, Record<string, string>> = {};

  for (const cssFile of cssFiles) {
    const sourceCssPath = path.join(tiddlersSourceDir, cssFile);
    const metaPath = path.join(tiddlersSourceDir, `${cssFile}.meta`);
    const [text, metaText] = await Promise.all([fs.readFile(sourceCssPath, "utf8"), fs.readFile(metaPath, "utf8")]);
    const compiled = await compileCss(sourceCssPath, text, config.tailwindSources);
    const fields: Record<string, string> = { text: compiled };
    parseMetaLines(metaText.trim(), fields);
    if (config.sourceDir === themeSourceDir) {
      assertThemeCssMeta(metaPath, fields);
    }
    tiddlers[String(fields.title)] = fields;
  }

  for (const tidFile of tidFiles) {
    const raw = await fs.readFile(path.join(tiddlersSourceDir, tidFile), "utf8");
    const sep = raw.indexOf("\n\n");
    const headerText = sep === -1 ? raw : raw.slice(0, sep);
    const body = sep === -1 ? "" : raw.slice(sep + 2);
    const fields: Record<string, string> = { text: body };
    parseMetaLines(headerText, fields);
    tiddlers[String(fields.title)] = fields;
  }

  for (const extra of config.extraTiddlers ?? []) {
    tiddlers[extra.title] = extra;
  }

  if (config.generatedJsTiddlers?.length) {
    for (const jsTid of config.generatedJsTiddlers) {
      const result = await esbuildBuild({
        entryPoints: [jsTid.entryPoint],
        bundle: true,
        format: "cjs",
        platform: "browser",
        target: "es2020",
        legalComments: "none",
        write: false,
        jsx: "automatic",
        external: ["$:/core/modules/widgets/widget.js"],
        define: { "process.env.NODE_ENV": '"production"' },
      });
      tiddlers[jsTid.title] = {
        title: jsTid.title,
        type: "application/javascript",
        "module-type": jsTid.moduleType,
        text: result.outputFiles[0].text,
      };
    }
  }

  const headerLines = [
    `title: ${pluginInfo["title"]}`,
    `name: ${pluginInfo["name"]}`,
    `description: ${pluginInfo["description"]}`,
    `author: ${pluginInfo["author"]}`,
    `version: ${pluginInfo["version"]}`,
    `core-version: ${pluginInfo["core-version"]}`,
    `plugin-type: ${pluginInfo["plugin-type"]}`,
    "type: application/json",
  ];
  const colorSchemes = pluginInfo[COLOR_SCHEMES_FIELD];
  if (typeof colorSchemes === "string") headerLines.push(`${COLOR_SCHEMES_FIELD}: ${colorSchemes}`);
  const dependents = pluginInfo["dependents"];
  if (Array.isArray(dependents) && dependents.length > 0) {
    headerLines.push(`dependents: ${dependents.map((d) => `[[${d}]]`).join(" ")}`);
  }

  const body = JSON.stringify({ tiddlers });
  await fs.mkdir(tiddlersDir, { recursive: true });
  await fs.writeFile(config.outputTidPath, `${headerLines.join("\n")}\n\n${body}\n`, "utf8");
}

/**
 * Builds the wiki iframe (TiddlyWiki core plus the first-party plugins) into
 * `outDir`, without Vite. The Docusaurus site calls it to host the web app.
 */
export const buildWikiTemplate = (outDir: string): Promise<void> =>
  (tiddlyBuildPlugin({ outputDir: outDir }).api as { build: () => Promise<void> }).build();

export function tiddlyBuildPlugin({ outputDir = defaultOutputDir }: { outputDir?: string } = {}): Plugin {
  let generationPromise: Promise<void> | null = null;

  async function ensureDirClean(dir: string) {
    await fs.rm(dir, { recursive: true, force: true });
    await fs.mkdir(dir, { recursive: true });
  }

  async function copyDir(sourceDir: string, destinationDir: string) {
    const source = sourceDir.endsWith(path.sep) ? sourceDir : `${sourceDir}${path.sep}`;
    await fs.cp(source, destinationDir, { recursive: true, force: true });
  }

  async function generateAdaptorTiddler() {
    const source = await fs.readFile(adaptorSourceFile, "utf8");
    const transformed = await transformWithEsbuild(source, adaptorSourceFile, {
      loader: "ts",
      target: "es2020",
      format: "iife",
      legalComments: "none",
    });
    const stripped = stripIifeWrapper(transformed.code).trim();
    const javascript = stripped + "\nObject.assign(exports, require_tauri_syncadaptor());";
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedAdaptorTid, `${ADAPTOR_TIDDLER.toHeader()}\n\n${javascript}\n`, "utf8");
  }

  async function generateSharedReactTiddler() {
    // Not esbuildBuild: this module holds the React that its plugins hand to the other bundles.
    const result = await esbuildRawBuild({
      stdin: { contents: sharedReactEntry, resolveDir: buildDir },
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      minify: minifyWiki(),
      write: false,
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedSharedReactTid, `${SHARED_REACT_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateShellTiddler() {
    const result = await esbuildBuild({
      entryPoints: [shellSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedShellTid, `${SHELL_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateLucideIconsTiddler() {
    const result = await esbuildBuild({
      stdin: { contents: 'export { icons } from "lucide";', resolveDir: buildDir },
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      minify: true,
      write: false,
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedLucideIconsTid, `${LUCIDE_ICONS_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateTrashTiddler() {
    const result = await esbuildBuild({
      entryPoints: [trashSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedTrashTid, `${TRASH_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateInboxTiddler() {
    const result = await esbuildBuild({
      entryPoints: [inboxSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedInboxTid, `${INBOX_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateAllTiddler() {
    const result = await esbuildBuild({
      entryPoints: [allSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedAllTid, `${ALL_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateGraphTiddler() {
    const worker = await esbuildBuild({
      entryPoints: [path.join(path.dirname(graphSourceFile), "layout-worker.ts")],
      bundle: true,
      format: "iife",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
    });
    const result = await esbuildBuild({
      entryPoints: [graphSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      define: {
        "process.env.NODE_ENV": '"production"',
        __GRAPH_LAYOUT_WORKER__: JSON.stringify(worker.outputFiles[0].text),
      },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedGraphTid, `${GRAPH_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateDashboardTiddler() {
    const result = await esbuildBuild({
      entryPoints: [path.join(dashboardSourceDir, "index.ts")],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedDashboardTid, `${DASHBOARD_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateCalendarTiddler() {
    const result = await esbuildBuild({
      entryPoints: [calendarSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedCalendarTid, `${CALENDAR_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateJournalTiddler() {
    const result = await esbuildBuild({
      entryPoints: [path.join(journalSourceDir, "index.tsx")],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedJournalTid, `${JOURNAL_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateWorkflowsTiddler() {
    const result = await esbuildBuild({
      entryPoints: [workflowsSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedWorkflowsTid, `${WORKFLOWS_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateCmdkTiddler() {
    const result = await esbuildBuild({
      entryPoints: [cmdkSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedCmdkTid, `${CMDK_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateTagEditorTiddler() {
    const result = await esbuildBuild({
      entryPoints: [tagEditorSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedTagEditorTid, `${TAG_EDITOR_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateRemindersTiddler() {
    const result = await esbuildBuild({
      entryPoints: [remindersSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedRemindersTid, `${REMINDERS_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateBabelTiddlers() {
    const build = (entry: string, extra: Record<string, unknown> = {}) =>
      esbuildBuild({
        entryPoints: [path.join(babelSourceDir, entry)],
        bundle: true,
        format: "cjs",
        platform: "browser",
        target: "es2020",
        legalComments: "none",
        write: false,
        ...extra,
      });
    const [babel, rule] = await Promise.all([
      build("babel.ts", {
        external: ["$:/core/modules/widgets/codeblock.js"],
        jsx: "automatic",
        define: { "process.env.NODE_ENV": '"production"' },
      }),
      build("babel-rule.ts"),
    ]);
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedBabelTid, `${BABEL_TIDDLER.toHeader()}\n\n${babel.outputFiles[0].text}\n`, "utf8");
    await fs.writeFile(
      generatedBabelRuleTid,
      `${BABEL_RULE_TIDDLER.toHeader()}\n\n${rule.outputFiles[0].text}\n`,
      "utf8",
    );
  }

  async function generateSrsClozeTiddlers() {
    const outputs: [string, string, TiddlerHeader][] = [
      [srsClozeRuleSourceFile, generatedSrsClozeRuleTid, SRS_CLOZE_RULE_TIDDLER],
      [srsClozeMarkdownSourceFile, generatedSrsClozeMarkdownTid, SRS_CLOZE_MARKDOWN_TIDDLER],
    ];
    await fs.mkdir(tiddlersDir, { recursive: true });
    for (const [entry, tid, header] of outputs) {
      const result = await esbuildBuild({
        entryPoints: [entry],
        bundle: true,
        format: "cjs",
        platform: "browser",
        target: "es2020",
        legalComments: "none",
        write: false,
      });
      await fs.writeFile(tid, `${header.toHeader()}\n\n${result.outputFiles[0].text}\n`, "utf8");
    }
  }

  /** tiddly-cite: the citation widget, the wikirule that emits it and the reference sync (no React). */
  async function generateCiteTiddlers() {
    const outputs: [string, string, TiddlerHeader][] = [
      ["index.ts", generatedCiteTid, CITE_TIDDLER],
      ["cite-rule.ts", generatedCiteRuleTid, CITE_RULE_TIDDLER],
      ["startup.ts", generatedCiteStartupTid, CITE_STARTUP_TIDDLER],
      ["settings-startup.tsx", generatedCiteSettingsTid, CITE_SETTINGS_TIDDLER],
      ["bibliography-widget.ts", generatedCiteBibliographyTid, CITE_BIBLIOGRAPHY_TIDDLER],
    ];
    await fs.mkdir(tiddlersDir, { recursive: true });
    for (const [entry, output, header] of outputs) {
      const result = await esbuildBuild({
        entryPoints: [path.join(citeSourceDir, entry)],
        bundle: true,
        format: "cjs",
        platform: "browser",
        target: "es2020",
        legalComments: "none",
        write: false,
        external: ["$:/core/modules/widgets/widget.js"],
        jsx: "automatic",
        define: { "process.env.NODE_ENV": '"production"' },
      });
      await fs.writeFile(output, `${header.toHeader()}\n\n${result.outputFiles[0].text}\n`, "utf8");
    }
  }

  async function generateOrgMacroTiddlers() {
    const outputs: [string, string, TiddlerHeader][] = [
      ["macro-rule.ts", generatedOrgMacroRuleTid, ORG_MACRO_RULE_TIDDLER],
      ["macro-widget.ts", generatedOrgMacroWidgetTid, ORG_MACRO_WIDGET_TIDDLER],
    ];
    await fs.mkdir(tiddlersDir, { recursive: true });
    for (const [entry, output, header] of outputs) {
      const result = await esbuildBuild({
        entryPoints: [path.join(orgSourceDir, entry)],
        bundle: true,
        format: "cjs",
        platform: "browser",
        target: "es2020",
        legalComments: "none",
        write: false,
        external: ["$:/core/modules/widgets/widget.js"],
        plugins: [orgaPatch],
      });
      await fs.writeFile(output, `${header.toHeader()}\n\n${result.outputFiles[0].text}\n`, "utf8");
    }
  }

  async function generateSrsTiddler() {
    const result = await esbuildBuild({
      entryPoints: [srsSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedSrsTid, `${SRS_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateHistoryTiddler() {
    const result = await esbuildBuild({
      entryPoints: [historySourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedHistoryTid, `${HISTORY_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateDocsTiddler() {
    const result = await esbuildBuild({
      entryPoints: [docsSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedDocsTid, `${DOCS_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateCollabTiddler() {
    const result = await esbuildBuild({
      entryPoints: [collabSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedCollabTid, `${COLLAB_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateBulletsTiddler() {
    const result = await esbuildBuild({
      entryPoints: [bulletsSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedBulletsTid, `${BULLETS_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateZettelkastenTiddler() {
    const result = await esbuildBuild({
      entryPoints: [zettelkastenSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedZettelkastenTid, `${ZETTELKASTEN_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateOrgTiddler() {
    const result = await esbuildBuild({
      entryPoints: [path.join(orgSourceDir, "index.ts")],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedOrgTid, `${ORG_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");

    const rule = await esbuildBuild({
      entryPoints: [path.join(orgSourceDir, "cookie-rule.ts")],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
    });
    await fs.writeFile(
      path.join(tiddlersDir, "tiddly-org-cookie-rule.tid"),
      `title: $:/plugins/tiddly-app-org/cookie-rule.js\ntype: application/javascript\nmodule-type: wikirule\n\n${rule.outputFiles[0].text}\n`,
      "utf8",
    );

    // The text/x-org parser (orga) and source editor (CodeMirror) are large, so each is its own
    // minified module; a module has one module-type.
    const bundles: [string, string, TiddlerHeader][] = [
      ["org-parser.ts", generatedOrgParserTid, ORG_PARSER_TIDDLER],
      ["org-editor.ts", generatedOrgEditorTid, ORG_EDITOR_TIDDLER],
    ];
    for (const [entry, output, header] of bundles) {
      const bundle = await esbuildBuild({
        entryPoints: [path.join(orgSourceDir, entry)],
        bundle: true,
        format: "cjs",
        platform: "browser",
        target: "es2020",
        legalComments: "none",
        minify: true,
        write: false,
        external: ["$:/core/modules/widgets/widget.js"],
        plugins: [orgaPatch],
      });
      await fs.writeFile(output, `${header.toHeader()}\n\n${bundle.outputFiles[0].text}\n`, "utf8");
    }
  }

  async function generateTreeTiddler() {
    const result = await esbuildBuild({
      entryPoints: [treeSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedTreeTid, `${TREE_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateUiKitTiddler() {
    const result = await esbuildBuild({
      entryPoints: [path.join(uiKitSourceDir, "kit.ts")],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedUiKitTid, `${UI_KIT_TIDDLER.toHeader()}\n\n${result.outputFiles[0].text}\n`, "utf8");
  }

  async function generateWorkshopTiddlers() {
    const bundle = async (entry: string, header: TiddlerHeader, outputTidPath: string) => {
      const result = await esbuildBuild({
        entryPoints: [path.join(workshopSourceDir, entry)],
        bundle: true,
        format: "cjs",
        platform: "browser",
        target: "es2020",
        legalComments: "none",
        write: false,
        minify: true,
        jsx: "automatic",
        define: { "process.env.NODE_ENV": '"production"' },
        external: ["$:/core/modules/widgets/widget.js"],
      });
      await fs.mkdir(tiddlersDir, { recursive: true });
      await fs.writeFile(outputTidPath, `${header.toHeader()}\n\n${result.outputFiles[0].text}\n`, "utf8");
    };
    await Promise.all([
      bundle("index.tsx", WORKSHOP_TIDDLER, generatedWorkshopTid),
      bundle("frame-startup.ts", WORKSHOP_FRAME_TIDDLER, generatedWorkshopFrameTid),
    ]);
  }

  async function generateBrowserTiddler() {
    const options = {
      bundle: true,
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
    } as const;
    // The script for web pages is a bundle of its own, which the widget holds as text.
    const page = await esbuildBuild({
      ...options,
      entryPoints: [path.join(browserSourceDir, "page-entry.ts")],
      format: "iife",
      minify: true,
    });
    const result = await esbuildBuild({
      ...options,
      entryPoints: [path.join(browserSourceDir, "index.tsx")],
      format: "cjs",
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: {
        "process.env.NODE_ENV": '"production"',
        TIDDLY_PAGE_SCRIPT: JSON.stringify(page.outputFiles[0].text),
      },
    });

    await fs.mkdir(tiddlersDir, { recursive: true });
    const code = result.outputFiles[0].text;
    await fs.writeFile(generatedBrowserTid, `${BROWSER_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateCanvasTiddler() {
    const result = await esbuildBuild({
      entryPoints: [path.join(canvasSourceDir, "index.tsx")],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedCanvasTid, `${CANVAS_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function generateExcalidrawLibTiddler() {
    const result = await esbuildBuild({
      entryPoints: [path.join(excalidrawSourceDir, "editor-lib.tsx")],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      minify: true,
      write: false,
      conditions: ["production"],
      plugins: [excalidrawBundlePlugin()],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedExcalidrawLibTid, `${EXCALIDRAW_LIB_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  /** Viewer widget, pdf.js as a lazily required `library` module, and the pdf.js worker as text. */
  async function generatePdfTiddlers() {
    const common = {
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      define: { "process.env.NODE_ENV": '"production"' },
    } as const;
    const [viewer, pdfjs, worker, pdfLib, snapshotGc] = await Promise.all([
      esbuildBuild({
        ...common,
        entryPoints: [path.join(pdfSourceDir, "index.tsx")],
        external: ["$:/core/modules/widgets/widget.js"],
        jsx: "automatic",
      }),
      esbuildBuild({ ...common, entryPoints: [path.join(pdfSourceDir, "pdfjs.ts")], minify: true }),
      // Classic script, not a module: it runs in a blob-URL Worker or, as a fallback, on the
      // main thread; either way it defines `pdfjsWorker`.
      esbuildBuild({
        ...common,
        entryPoints: [pdfjsWorkerFile],
        format: "iife",
        globalName: "pdfjsWorker",
        minify: true,
      }),
      // Annotation write-back without the app (published wikis); required only when used.
      esbuildBuild({ ...common, entryPoints: [path.join(pdfSourceDir, "pdflib.ts")], minify: true }),
      esbuildBuild({ ...common, entryPoints: [path.join(pdfSourceDir, "snapshot-gc-startup.ts")] }),
    ]);
    await fs.mkdir(tiddlersDir, { recursive: true });
    await Promise.all([
      fs.writeFile(generatedPdfTid, `${PDF_TIDDLER.toHeader()}\n\n${viewer.outputFiles[0].text}\n`, "utf8"),
      fs.writeFile(
        generatedPdfSnapshotGcTid,
        `${PDF_SNAPSHOT_GC_TIDDLER.toHeader()}\n\n${snapshotGc.outputFiles[0].text}\n`,
        "utf8",
      ),
      fs.writeFile(generatedPdfLibTid, `${PDFLIB_TIDDLER.toHeader()}\n\n${pdfLib.outputFiles[0].text}\n`, "utf8"),
      fs.writeFile(generatedPdfjsTid, `${PDFJS_TIDDLER.toHeader()}\n\n${pdfjs.outputFiles[0].text}\n`, "utf8"),
      fs.writeFile(
        generatedPdfWorkerTid,
        `title: $:/plugins/tiddly-app-pdf/pdf.worker.js\ntype: text/plain\n\n${worker.outputFiles[0].text}\n`,
        "utf8",
      ),
    ]);
  }

  /** The widget and parser stay small: neither imports the editor library. */
  async function generateExcalidrawTiddlers() {
    const outputs: Array<[string, TiddlerHeader, string]> = [
      ["index.ts", EXCALIDRAW_WIDGET_TIDDLER, generatedExcalidrawWidgetTid],
      ["parser.ts", EXCALIDRAW_PARSER_TIDDLER, generatedExcalidrawParserTid],
    ];
    await fs.mkdir(tiddlersDir, { recursive: true });
    await Promise.all(
      outputs.map(async ([entry, header, outPath]) => {
        const result = await esbuildBuild({
          entryPoints: [path.join(excalidrawSourceDir, entry)],
          bundle: true,
          format: "cjs",
          platform: "browser",
          target: "es2020",
          legalComments: "none",
          write: false,
          external: ["$:/core/modules/widgets/widget.js"],
        });
        await fs.writeFile(outPath, `${header.toHeader()}\n\n${result.outputFiles[0].text}\n`, "utf8");
      }),
    );
  }

  async function generateEditorWidgetsTiddler() {
    const result = await esbuildBuild({
      entryPoints: [path.join(editorSourceDir, "widgets.tsx")],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });

    const code = result.outputFiles[0].text;
    const header = [
      "title: $:/plugins/tiddly-app-editor/widgets",
      "type: application/javascript",
      "module-type: widget",
    ].join("\n");
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedEditorWidgetsTid, `${header}\n\n${code}\n`, "utf8");
  }

  async function packFirstPartyPlugins() {
    const names = (await fs.readdir(tiddlersDir)).filter((name) => name.endsWith(".tid"));
    const files = new Map(
      await Promise.all(
        names.map(async (name) => [name, await fs.readFile(path.join(tiddlersDir, name), "utf8")] as const),
      ),
    );
    const { remove, write } = foldIntoPluginPacks(files, FIRST_PARTY_PLUGINS);
    await Promise.all(remove.map((name) => fs.rm(path.join(tiddlersDir, name))));
    await Promise.all(
      write.map(({ fileName, content }) => fs.writeFile(path.join(tiddlersDir, fileName), content, "utf8")),
    );
  }

  async function buildWiki() {
    await ensureDirClean(generatedTemplateDir);
    await copyDir(templateDir, generatedTemplateDir);
    await Promise.all([
      generateAdaptorTiddler(),
      generateSharedReactTiddler(),
      generateShellTiddler(),
      generateLucideIconsTiddler(),
      generateTrashTiddler(),
      generateInboxTiddler(),
      generateAllTiddler(),
      generateGraphTiddler(),
      generateDashboardTiddler(),
      generateCalendarTiddler(),
      generateJournalTiddler(),
      generateZettelkastenTiddler(),
      generateOrgTiddler(),
      generateWorkflowsTiddler(),
      generateCmdkTiddler(),
      generateTagEditorTiddler(),
      generateRemindersTiddler(),
      generateHistoryTiddler(),
      generateCollabTiddler(),
      generateDocsTiddler(),
      generateSrsTiddler(),
      generateSrsClozeTiddlers(),
      generateBabelTiddlers(),
      generateCiteTiddlers(),
      generateOrgMacroTiddlers(),
      generatePluginPack({
        sourceDir: path.join(orgSourceDir, "macros"),
        outputTidPath: generatedOrgMacroLibraryTid,
        tailwindSources: [],
      }),
      generateBulletsTiddler(),
      generateTreeTiddler(),
      generateUiKitTiddler(),
      generateWorkshopTiddlers(),
      generatePluginPack({
        sourceDir: boardSourceDir,
        outputTidPath: generatedBoardTid,
        generatedJsTiddlers: [
          {
            entryPoint: path.join(boardSourceDir, "index.tsx"),
            title: "$:/plugins/tiddly-app-board/board.js",
            moduleType: "widget",
          },
          {
            entryPoint: path.join(boardSourceDir, "relinker.ts"),
            title: "$:/plugins/tiddly-app-board/relinker.js",
            moduleType: "relinker",
          },
        ],
        tailwindSources: [],
      }),
      generateBrowserTiddler(),
      generateCanvasTiddler(),
      generateExcalidrawLibTiddler(),
      generatePdfTiddlers(),
      generateExcalidrawTiddlers(),
      generateEditorWidgetsTiddler(),
      generatePluginPack({
        sourceDir: themeSourceDir,
        outputTidPath: generatedThemeTid,
        extraTiddlers: [firstPartyThemesTiddler(), ...themeStyleTiddlers()],
        tailwindSources: [],
      }),
      generatePluginPack({
        sourceDir: layoutSourceDir,
        outputTidPath: generatedLayoutTid,
        extraTiddlers: [themeFontsTiddler(), tiddlyWikiPaletteTiddler()],
        tailwindSources: [
          path.join(layoutSourceDir, twSourceGlob),
          path.join(buildDir, "..", "wiki", "template-src", twSourceGlob),
          path.join(buildDir, "..", "wiki", "plugins", twSourceGlob),
          path.join(shellComponentsSourceDir, twSourceGlob),
        ],
      }),
      generatePluginPack({
        sourceDir: editorSourceDir,
        outputTidPath: generatedEditorTid,
        generatedJsTiddlers: [
          {
            entryPoint: path.join(editorSourceDir, "widgets.tsx"),
            title: "$:/plugins/tiddly-app-editor/widgets",
            moduleType: "widget",
          },
          {
            entryPoint: path.join(editorSourceDir, "markdown-storage.ts"),
            title: "$:/plugins/tiddly-app-editor/markdown-storage.js",
            moduleType: "tiddly-save-transform",
          },
          {
            entryPoint: path.join(editorSourceDir, "note-links.ts"),
            title: "$:/plugins/tiddly-app-editor/note-links.js",
            moduleType: "startup",
          },
          {
            entryPoint: path.join(editorSourceDir, "link-relinker.ts"),
            title: "$:/plugins/tiddly-app-editor/link-relinker.js",
            moduleType: "relinker",
          },
          {
            entryPoint: path.join(editorSourceDir, "tree-relinker.ts"),
            title: "$:/plugins/tiddly-app-editor/tree-relinker.js",
            moduleType: "relinker",
          },
          {
            entryPoint: path.join(editorSourceDir, "markdown-read-embed.ts"),
            title: "$:/plugins/tiddly-app-editor/markdown-read-embed.js",
            moduleType: "startup",
          },
        ],
        tailwindSources: [editorSourceDir],
      }),
    ]);

    await packFirstPartyPlugins();

    await fs.rm(outputDir, { recursive: true, force: true });
    await fs.mkdir(outputDir, { recursive: true });

    await execFileAsync(
      process.execPath,
      [tiddlyWikiCli, generatedTemplateDir, "--output", outputDir, "--build", "app"],
      {
        cwd: path.join(buildDir, "..", ".."),
      },
    );

    const indexPath = path.join(outputDir, "index.html");
    await fs.access(indexPath);
  }

  async function queueBuild() {
    if (!generationPromise) {
      generationPromise = buildWiki().finally(() => {
        generationPromise = null;
      });
    }
    return generationPromise;
  }

  return {
    name: "tiddlywiki-build",
    api: { build: queueBuild },
    configResolved({ command }) {
      if (command === "build") process.env.TIDDLY_MINIFY_WIKI ??= "1";
    },
    async buildStart() {
      watchTargets.forEach((target) => {
        this.addWatchFile(target);
      });
      await queueBuild();
    },
    async handleHotUpdate(context) {
      if (!isWatchedPath(context.file)) {
        return;
      }
      await queueBuild();
      context.server.ws.send({
        type: "custom",
        event: "tiddlywiki:rebuilt",
        data: { at: Date.now(), file: context.file },
      });
      return [];
    },
  };
}

function stripIifeWrapper(code: string): string {
  const trimmed = code.trim();
  const match = trimmed.match(/^\(\(\) => \{\n?([\s\S]*)\n?\}\)\(\);?$/);
  if (!match) {
    return trimmed;
  }
  return match[1];
}
