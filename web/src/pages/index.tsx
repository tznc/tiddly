import Link from "@docusaurus/Link";
import useBaseUrl from "@docusaurus/useBaseUrl";
import useDocusaurusContext from "@docusaurus/useDocusaurusContext";
import Layout from "@theme/Layout";
import ThemedImage from "@theme/ThemedImage";
import type { ReactNode } from "react";
import AppWindow, { PhoneWindow } from "../components/AppWindow";
import JsonLd from "../components/JsonLd";
import { Hosted, LocalFiles, Workshop } from "../components/Highlights";
import { AiNative, Close, Demo, Questions } from "../components/HomeSections";
import type { DemoVideo } from "../lib/demo-video";
import { organization, website } from "../lib/structured-data";
import Plugins from "../components/Plugins";
import Tour from "../components/Tour";
import styles from "./index.module.css";

const PLATFORMS = [
  { name: "macOS" },
  { name: "Windows" },
  { name: "Linux" },
  { name: "iOS", preview: true },
  { name: "Android", preview: true },
];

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
          <h1 className={styles.title}>Tiddly: your knowledge base in every app and on every device</h1>
          <p className={styles.lead}>
            Tiddly is built on TiddlyWiki, so it is fully programmable and fully customizable. It is fully Markdown
            compatible and opens Obsidian vaults on a computer.
          </p>
          <div className={styles.actions}>
            <Link className={`button button--primary ${styles.btn}`} to="/download/">
              Download Tiddly
            </Link>
            <Link className={`button ${styles.btn} ${styles.secondary}`} to="/docs/">
              Read the docs
            </Link>
          </div>
          <ul className={styles.platforms} aria-label="Platforms">
            {PLATFORMS.map(({ name, preview }) => (
              <li key={name}>
                {name} {preview ? <span className={styles.preview}>Preview</span> : null}
              </li>
            ))}
          </ul>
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
