import useBaseUrl from "@docusaurus/useBaseUrl";
import ThemedImage from "@theme/ThemedImage";
import type { ReactNode } from "react";
import { HERO_SHOTS } from "../../lib/hero-shots";
import styles from "./styles.module.css";

// Close-ups of the real app in one grid, as `npm run hero-shots` in e2e/ takes them.
export default function HeroShowcase(): ReactNode {
  const images = useBaseUrl("/img/hero/");
  return (
    <ul className={styles.grid} aria-label="Features" data-testid="hero-stage">
      {HERO_SHOTS.map(({ slug, name, alt, preview }) => (
        <li key={slug}>
          <ThemedImage
            alt={alt}
            width={1200}
            height={800}
            sources={{ light: `${images}${slug}-light.webp`, dark: `${images}${slug}-dark.webp` }}
          />
          {name} {preview ? <span className={styles.preview}>Preview</span> : null}
        </li>
      ))}
    </ul>
  );
}
