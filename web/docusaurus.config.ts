import appShell, { APP_SHELL_STATIC_DIR } from "./plugins/app-shell";
import { supabaseConfig } from "./src/lib/app-shell";
import docsSearch from "./docs-search-plugin";
import llmsTxt from "./plugins/llms-txt";
import markdownPages from "./plugins/markdown-pages";
import preloadFonts from "./plugins/preload-fonts";
import { demoVideo } from "./src/lib/demo-video";
import { gtagOptions } from "./src/lib/analytics";
import { codeTheme } from "./src/lib/code-theme";
import { publishedVersion } from "./src/lib/downloads";
import type { Config } from "@docusaurus/types";
import type * as Preset from "@docusaurus/preset-classic";
import { DISCORD_INVITE_URL } from "./src/discord";

// Runs in Node.js: no browser APIs or JSX here.

const config: Config = {
  title: "Tiddly",
  // The homepage meta description.
  tagline:
    "Tiddly is a TiddlyWiki app for macOS, Windows and Linux, with iOS and Android in preview. It is fully Markdown compatible and opens Obsidian vaults.",
  favicon: "favicon.png",

  future: {
    v4: true,
    faster: true,
  },

  url: "https://tiddly.app",
  baseUrl: "/",
  // One canonical form per URL: /page 301s to /page/.
  trailingSlash: true,
  onBrokenLinks: "throw",

  // htmlLang en-US also makes og:locale en_US.
  i18n: { defaultLocale: "en", locales: ["en"], localeConfigs: { en: { htmlLang: "en-US" } } },

  // The icons live with the design tokens, shared with the app. static/ holds only the
  // gitignored demo video (web/demo), which Deploy Web renders; it may be absent.
  // plugins/app-shell.ts builds the web app's wiki iframe into APP_SHELL_STATIC_DIR.
  staticDirectories: ["../design/brand", "static", APP_SHELL_STATIC_DIR],

  // The Supabase project backs sign-in and billing on /account/ and /pricing/.
  customFields: {
    supabaseUrl: supabaseConfig(process.env).url,
    supabaseAnonKey: supabaseConfig(process.env).anonKey,
    // The homepage shows the demo video only when Deploy Web rendered it into static/.
    demoVideo: demoVideo(`${__dirname}/static`),
  },

  // PostCSS searches for a config from each CSS file's folder upward. For ../design/tokens.css it
  // finds the app's Tailwind config at the repo root, which fails without the root dependencies.
  plugins: [
    docsSearch,
    appShell,
    llmsTxt,
    markdownPages,
    preloadFonts,
    () => ({
      name: "web-postcss-config",
      configurePostCss: (options) => ({ ...options, config: require.resolve("./postcss.config.cjs") }),
    }),
  ],

  presets: [
    [
      "classic",
      {
        docs: {
          sidebarPath: "./sidebars.ts",
          editUrl: "https://github.com/tznc/tiddly/edit/main/web/",
          // Git dates: on the page, in its TechArticle and in the sitemap.
          showLastUpdateTime: true,
        },
        blog: false,
        sitemap: { lastmod: "date" },
        gtag: gtagOptions(process.env),
        theme: {
          customCss: [
            require.resolve("@fontsource-variable/figtree"),
            require.resolve("@fontsource-variable/gabarito"),
            require.resolve("@fontsource/dm-mono/400.css"),
            "../design/tokens.css",
            "./src/css/custom.css",
          ],
        },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    colorMode: { respectPrefersColorScheme: true },
    // Link previews. Doc pages override og:type with article (src/theme/DocItem/Metadata).
    image: "social-card.png",
    metadata: [
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Tiddly" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:alt", content: "Tiddly: your knowledge base in every app and on every device" },
      { name: "twitter:image:alt", content: "Tiddly: your knowledge base in every app and on every device" },
      ...(process.env.GITHUB_EVENT_NAME === "pull_request" ? [{ name: "robots", content: "noindex" }] : []),
    ],
    navbar: {
      title: "tiddly",
      // 256px WebP copies of design/brand/logo-*.png, which are 512px and about 450 KB each.
      logo: { alt: "Tiddly icon", src: "img/logo-light.webp", srcDark: "img/logo-dark.webp", width: 32, height: 32 },
      items: [
        {
          type: "dropdown",
          label: "Docs",
          position: "left",
          items: [
            { type: "docSidebar", sidebarId: "docsSidebar", label: "User guide" },
            { type: "docSidebar", sidebarId: "serviceSidebar", label: "Hosted service" },
            { type: "docSidebar", sidebarId: "authoringSidebar", label: "Plugin guides" },
            { to: "/docs/reference/plugins/", label: "Plugin API" },
            { to: "/docs/reference/compatibility/", label: "Compatibility" },
          ],
        },
        { to: "/search/", label: "Search", position: "right" },
        { to: "/pricing/", label: "Pricing", position: "right" },
        { to: "/download/", label: "Download", position: "right", className: "navbar-download" },
        { href: "https://github.com/tznc/tiddly", label: "GitHub", position: "right" },
      ],
    },
    footer: {
      style: "light",
      links: [
        {
          title: "Product",
          items: [
            { label: "Download", to: "/download/" },
            { label: "Pricing", to: "/pricing/" },
            { label: "Hosted service", to: "/docs/service/" },
            { label: "Compatibility", to: "/docs/reference/compatibility/" },
          ],
        },
        {
          title: "Docs",
          items: [
            { label: "Overview", to: "/docs/" },
            { label: "Install", to: "/docs/getting-started/installation/" },
            { label: "Backups", to: "/docs/guides/back-up-wiki/" },
            { label: "Wiki folders", to: "/docs/concepts/wiki-folders/" },
            { label: "Advanced TiddlyWiki", to: "/docs/advanced/" },
          ],
        },
        {
          title: "Plugins",
          items: [
            { label: "Plugin authoring", to: "/docs/authoring/" },
            { label: "Plugin API", to: "/docs/reference/plugins/" },
          ],
        },
        {
          title: "Community",
          items: [
            { label: "GitHub", href: "https://github.com/tznc/tiddly" },
            { label: "Discord", href: DISCORD_INVITE_URL },
          ],
        },
      ],
      copyright: `© ${new Date().getFullYear()} Tiddly`,
    },
    prism: { theme: codeTheme, darkTheme: codeTheme },
  } satisfies Preset.ThemeConfig,
};

// The release version names the files on the download page.
export default async (): Promise<Config> => ({
  ...config,
  customFields: { ...config.customFields, releaseVersion: await publishedVersion() },
});
