import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import Layout from '@theme/Layout';
import type {ReactNode} from 'react';
import styles from './index.module.css';

// A holding page until the landing page design is chosen.
export default function Home(): ReactNode {
  const {siteConfig} = useDocusaurusContext();
  return (
    <Layout title="A desktop app for TiddlyWiki folders" description={siteConfig.tagline}>
      <main className={styles.hero}>
        <p className={styles.notice}>Version 0.1 for macOS</p>
        <h1 className={styles.title}>A TiddlyWiki app for your notes folder</h1>
        <p className={styles.lead}>
          Point Tiddly at a folder and it opens as a wiki. Every note is saved as its own .tid
          file, so your notes stay in a folder you own.
        </p>
        <div className={styles.actions}>
          <Link className="button button--primary button--lg" to="/docs/getting-started/installation/">
            Install Tiddly
          </Link>
          <Link className={`button button--lg ${styles.secondary}`} to="/docs/">
            Read the docs
          </Link>
        </div>
      </main>
    </Layout>
  );
}
