import Link from "@docusaurus/Link";
import { useLocation } from "@docusaurus/router";
import useDocusaurusContext from "@docusaurus/useDocusaurusContext";
import useIsBrowser from "@docusaurus/useIsBrowser";
import Layout from "@theme/Layout";
import clsx from "clsx";
import type { ReactNode } from "react";
import {
  RELEASES_HREF,
  detectPlatform,
  listPlatforms,
  pickedPlatform,
  releaseAssets,
  type InstallerLink,
  type PlatformDownloads,
} from "@site/src/lib/downloads";
import styles from "./download.module.css";
import JsonLd from "@site/src/components/JsonLd";
import { softwareApplication } from "@site/src/lib/structured-data";

const DownloadGlyph = (): ReactNode => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 3v12m-5-5 5 5 5-5M4 20h16" />
  </svg>
);

const Installer = ({ installer, className }: { installer: InstallerLink; className?: string }): ReactNode =>
  installer.disabled ? (
    // A store listing that is not live yet: shown, not linked.
    <span className={clsx(className, styles.disabled)} aria-disabled="true">
      <DownloadGlyph />
      <span>{installer.label}</span>
      <span className={styles.soon}>Coming soon</span>
    </span>
  ) : (
    <a className={className} href={installer.href}>
      <DownloadGlyph />
      <span>{installer.label}</span>
      {installer.format ? <span className={styles.format}>{installer.format}</span> : null}
    </a>
  );

const PreviewTag = (): ReactNode => <span className={styles.preview}>Preview</span>;

const Focus = ({ platform, detected }: { platform: PlatformDownloads; detected: boolean }): ReactNode => (
  <section className={styles.focus} aria-labelledby="focus-name">
    <div className={styles.focusHead}>
      <h2 id="focus-name">Download for {platform.name}</h2>
      {platform.preview ? <PreviewTag /> : null}
      {detected ? <span className={styles.tag}>Your system</span> : null}
    </div>
    <div className={styles.focusRows}>
      {platform.installers.map((installer, i) => (
        <Installer
          key={installer.href}
          installer={installer}
          className={clsx(
            "button button--lg",
            styles.row,
            i === 0 && !installer.disabled ? "button--primary" : styles.secondary,
          )}
        />
      ))}
    </div>
    {platform.installers.every((installer) => installer.disabled) ? (
      <p className={styles.note}>
        Tiddly is not in the App Store yet. You can install it on a computer or an Android phone today.
      </p>
    ) : null}
  </section>
);

const Others = ({ platforms }: { platforms: PlatformDownloads[] }): ReactNode => (
  <section className={styles.others} aria-labelledby="others">
    <h2 id="others">Other platforms</h2>
    <ul className={styles.cards}>
      {platforms.map((platform) => (
        <li key={platform.id} className={styles.card}>
          <div className={styles.cardHead}>
            <h3>{platform.name}</h3>
            {platform.preview ? <PreviewTag /> : null}
          </div>
          {platform.installers.map((installer) => (
            <Installer key={installer.href} installer={installer} className={styles.link} />
          ))}
        </li>
      ))}
    </ul>
  </section>
);

// Ported from treq's download page: the visitor's platform in front, the others below.
export default function DownloadPage(): ReactNode {
  const { siteConfig } = useDocusaurusContext();
  const version = String(siteConfig.customFields?.releaseVersion);
  const isBrowser = useIsBrowser();
  const { search } = useLocation();
  // The server render has no user agent, so it shows macOS first. The platform picked in the
  // link, or else the visitor's, moves to the front after hydration.
  const current = isBrowser ? detectPlatform(navigator.userAgent) : null;
  const [focus, ...others] = listPlatforms(releaseAssets(version), (isBrowser && pickedPlatform(search)) || current);

  return (
    <Layout
      title="Download Tiddly, the TiddlyWiki app"
      description="Download Tiddly, a TiddlyWiki app for macOS, Windows and Linux. The iOS and Android apps are in preview."
    >
      <JsonLd data={[softwareApplication()]} />
      <main className={styles.page}>
        <header className={styles.intro}>
          <p className={styles.label}>Version {version}</p>
          <h1 className={styles.title}>Download Tiddly</h1>
          <p className={styles.lead}>
            Tiddly runs on macOS, Windows and Linux. The iOS and Android apps are in preview.
          </p>
          <p className={styles.links}>
            <Link to="/docs/">Open an existing wiki</Link>
            <Link to="/docs/getting-started/installation/">Build it from source</Link>
            <Link to="/docs/compare/tiddlydesktop/">Compare with TiddlyDesktop</Link>
            <Link to="/docs/compare/obsidian/">Compare with Obsidian</Link>
            <a href={RELEASES_HREF} target="_blank" rel="noopener noreferrer">
              See every file on GitHub
            </a>
          </p>
        </header>
        {focus ? <Focus platform={focus} detected={focus.id === current} /> : null}
        {others.length > 0 ? <Others platforms={others} /> : null}
      </main>
    </Layout>
  );
}
