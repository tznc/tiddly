import Link from '@docusaurus/Link';
import useBaseUrl from '@docusaurus/useBaseUrl';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import Layout from '@theme/Layout';
import ThemedImage from '@theme/ThemedImage';
import type {ReactNode} from 'react';
import AppWindow from '../components/AppWindow';
import Tour from '../components/Tour';
import styles from './index.module.css';

// Layout F: the centred night layout on the light paper theme.
export default function Home(): ReactNode {
  const {siteConfig} = useDocusaurusContext();
  return (
    <Layout title="A desktop app for TiddlyWiki folders" description={siteConfig.tagline}>
      <main>
        <div className={styles.hero}>
          <p className={styles.pill}>Version 0.1</p>
          <h1 className={styles.title}>
            <ThemedImage
              className={styles.mark}
              alt=""
              width={72}
              height={72}
              sources={{light: useBaseUrl('/logo-light.png'), dark: useBaseUrl('/logo-dark.png')}}
            />
            Desktop TiddlyWiki, one file per note
          </h1>
          <p className={styles.lead}>
            Point Tiddly at a folder and it opens as a wiki. Every note is saved as its own .tid
            file, in a folder you own.
          </p>
          <div className={styles.actions}>
            <Link className={`button button--primary ${styles.btn}`} to="/download/">
              Download Tiddly
            </Link>
            <Link className={`button ${styles.btn} ${styles.secondary}`} to="/docs/">
              Read the docs
            </Link>
          </div>
          <div className={styles.frame}>
            <AppWindow />
          </div>
        </div>
        <Tour />
      </main>
    </Layout>
  );
}
