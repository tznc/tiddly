import Link from "@docusaurus/Link";
import useBaseUrl from "@docusaurus/useBaseUrl";
import useDocusaurusContext from "@docusaurus/useDocusaurusContext";
import Layout from "@theme/Layout";
import ThemedImage from "@theme/ThemedImage";
import { useEffect, useState, type ReactNode } from "react";
import AppWindow, { PhoneWindow } from "../components/AppWindow";
import JsonLd from "../components/JsonLd";
import { Hosted, LocalFiles, Workshop } from "../components/Highlights";
import { AiNative, Close, Demo, Questions } from "../components/HomeSections";
import { DISCORD_INVITE_URL } from "../discord";
import { APP_SHELL_BASE } from "../lib/app-shell";
import type { DemoVideo } from "../lib/demo-video";
import { onlineCount } from "../lib/discord-online";
import { STORES_LIVE, type PlatformId } from "../lib/downloads";
import { PLATFORM_ICONS } from "../lib/platform-icons";
import { organization, website } from "../lib/structured-data";
import Plugins from "../components/Plugins";
import Tour from "../components/Tour";
import styles from "./index.module.css";

const PLATFORMS: { id: PlatformId; name: string; preview?: boolean; soon?: boolean }[] = [
  { id: "macos", name: "macOS" },
  { id: "windows", name: "Windows" },
  { id: "linux", name: "Linux" },
  { id: "ios", name: "iOS", preview: true, soon: !STORES_LIVE },
  { id: "android", name: "Android", preview: true },
];

const DiscordGlyph = (): ReactNode => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
  </svg>
);

const PlatformGlyph = ({ id }: { id: PlatformId }): ReactNode => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d={PLATFORM_ICONS[id]} />
  </svg>
);

// Shown only once Discord answers with someone online.
const OnlinePill = (): ReactNode => {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    void onlineCount().then(setCount);
  }, []);
  return count ? <span className={styles.online}>{count.toLocaleString("en")} online</span> : null;
};

// Layout F: the centred night layout on the light paper theme.
export default function Home(): ReactNode {
  const { siteConfig } = useDocusaurusContext();
  const video = siteConfig.customFields?.demoVideo as DemoVideo | null;
  return (
    <Layout title="TiddlyWiki for desktop and mobile" description={siteConfig.tagline}>
      <JsonLd data={[website(), organization()]} />
      <main>
        <div className={styles.hero}>
          <ThemedImage
            className={styles.logo}
            alt="Tiddly"
            width={112}
            height={112}
            sources={{ light: useBaseUrl("/img/logo-light.webp"), dark: useBaseUrl("/img/logo-dark.webp") }}
          />
          <h1 className={styles.title}>Your knowledge base in every app and on every device</h1>
          <p className={styles.lead}>
            Tiddly is built on TiddlyWiki, so it is fully programmable and fully customizable. It is fully Markdown
            compatible and opens Obsidian vaults on a computer.
          </p>
          <div className={styles.actions} data-testid="hero-actions">
            {/* A plain link: the app page needs a full load to get its CSP. */}
            <a className={`button button--primary ${styles.btn}`} href={APP_SHELL_BASE}>
              Open Tiddly Web
            </a>
            <Link className={`button ${styles.btn} ${styles.secondary}`} to="/docs/">
              Read the docs
            </Link>
          </div>
          <p className={styles.platformsLabel}>Or download the full app:</p>
          <ul className={styles.platforms} aria-label="Platforms">
            {PLATFORMS.map(({ id, name, preview, soon }) => (
              <li key={id}>
                {soon ? (
                  // No store listing yet: shown, not linked.
                  <span className={`button ${styles.platform} ${styles.unavailable}`} aria-disabled="true">
                    <PlatformGlyph id={id} />
                    {name} <span className={styles.preview}>Soon</span>
                  </span>
                ) : (
                  <Link
                    className={`button ${styles.secondary} ${styles.platform}`}
                    to={`/download/?platform=${id}`}
                    aria-label={`Download for ${name}${preview ? " Preview" : ""}`}
                  >
                    <PlatformGlyph id={id} />
                    {name} {preview ? <span className={styles.preview}>Preview</span> : null}
                  </Link>
                )}
              </li>
            ))}
          </ul>
          <Link className={styles.community} href={DISCORD_INVITE_URL}>
            <DiscordGlyph />
            <span className={styles.communityLabel}>Join the Community</span>
            <OnlinePill />
          </Link>
          <div className={styles.stage} data-testid="hero-stage">
            <div className={styles.canvas}>
              <div className={styles.frame}>
                <AppWindow />
              </div>
              <div className={styles.phone}>
                <PhoneWindow />
              </div>
            </div>
          </div>
        </div>
        {video && <Demo video={video} />}
        <LocalFiles />
        <Hosted />
        <AiNative />
        <Workshop />
        <Plugins />
        <Tour />
        <Questions />
        <Close />
      </main>
    </Layout>
  );
}
