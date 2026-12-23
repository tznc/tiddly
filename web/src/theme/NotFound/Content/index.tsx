import Link from "@docusaurus/Link";
import Heading from "@theme/Heading";
import styles from "./styles.module.css";

/** The 404 page's content, in place of the theme's default. */
export default function NotFoundContent() {
  return (
    <main className={`container ${styles.page}`}>
      <Heading as="h1">This page doesn’t exist</Heading>
      <p>The address may be mistyped, or the page may have moved. Search finds every page of the docs.</p>
      <div className={styles.links}>
        <Link className="button button--secondary" to="/search/">
          Search the docs
        </Link>
        <Link to="/docs/">Read the docs</Link>
        <Link to="/">Go to the homepage</Link>
      </div>
    </main>
  );
}
