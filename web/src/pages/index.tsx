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

const PLATFORMS = ['macOS', 'Windows', 'Linux', 'iOS', 'Android'];

// Layout F: the centred night layout on the light paper theme.
export default function Home(): ReactNode {
  const {siteConfig} = useDocusaurusContext();
  return (
    <Layout title="TiddlyWiki for desktop and mobile" description={siteConfig.tagline}>
<<<<<<< HEAD
      <main>
        <div className={styles.hero}>
          <ThemedImage
            className={styles.logo}
            alt="Tiddly"
            width={112}
            height={112}
            sources={{light: useBaseUrl('/logo-light.png'), dark: useBaseUrl('/logo-dark.png')}}
          />
          <h1 className={styles.title}>Your TiddlyWiki on every device</h1>
          <p className={styles.lead}>
            Tiddly is a TiddlyWiki app for desktop and mobile. Every note is saved as its own .tid
            file, in a folder you own.
          </p>
          <div className={styles.actions}>
            <Link className={`button button--primary ${styles.btn}`} to="/download/">
              Download Tiddly
            </Link>
            <Link className={`button ${styles.btn} ${styles.secondary}`} to="/docs/">
              Read the docs
            </Link>
=======
      <main className={styles.hero}>
        <ThemedImage
          className={styles.logo}
          alt="Tiddly"
          width={112}
          height={112}
          sources={{light: useBaseUrl('/logo-light.png'), dark: useBaseUrl('/logo-dark.png')}}
        />
        <h1 className={styles.title}>Your TiddlyWiki on every device</h1>
        <p className={styles.lead}>
          Tiddly is a TiddlyWiki app for desktop and mobile. It saves every note as its own .tid
          file, so your wiki stays plain files.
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
          {PLATFORMS.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
        <div className={styles.stage}>
          <div className={styles.frame}>
            <AppWindow />
>>>>>>> claude/festive-goodall-94b287-web-night
          </div>
          <ul className={styles.platforms} aria-label="Platforms">
            {PLATFORMS.map((name) => (
              <li key={name}>{name}</li>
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
