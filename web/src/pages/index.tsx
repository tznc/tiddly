import Link from '@docusaurus/Link';
import useBaseUrl from '@docusaurus/useBaseUrl';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import Layout from '@theme/Layout';
import ThemedImage from '@theme/ThemedImage';
import type {ReactNode} from 'react';
import AppWindow, {PhoneWindow} from '../components/AppWindow';
import {Agents, Close, Questions, Workflows} from '../components/HomeSections';
import Tour from '../components/Tour';
import styles from './index.module.css';

const PLATFORMS = [
  {name: 'macOS'},
  {name: 'Windows'},
  {name: 'Linux'},
  {name: 'iOS', preview: true},
  {name: 'Android', preview: true},
];

// Layout F: the centred night layout on the light paper theme.
export default function Home(): ReactNode {
  const {siteConfig} = useDocusaurusContext();
  return (
    <Layout title="TiddlyWiki for desktop and mobile" description={siteConfig.tagline}>
      <main>
        <div className={styles.hero}>
          <ThemedImage
            className={styles.logo}
            alt="Tiddly"
            width={112}
            height={112}
            sources={{light: useBaseUrl('/logo-light.png'), dark: useBaseUrl('/logo-dark.png')}}
          />
          <h1 className={styles.title}>Your knowledge base in every app and on every device</h1>
          <p className={styles.lead}>
            Tiddly is built on TiddlyWiki, so it is fully programmable and fully customizable. It is
            fully Markdown compatible and opens Obsidian vaults on a computer.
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
            {PLATFORMS.map(({name, preview}) => (
              <li key={name}>
                {name}
                {preview ? <span className={styles.preview}>Preview</span> : null}
              </li>
            ))}
          </ul>
          <div className={styles.stage}>
            <div className={styles.frame}>
              <AppWindow />
            </div>
            <div className={styles.phone}>
              <PhoneWindow />
            </div>
          </div>
        </div>
        <Tour />
        <Workflows />
        <Agents />
        <Questions />
        <Close />
      </main>
    </Layout>
  );
}
