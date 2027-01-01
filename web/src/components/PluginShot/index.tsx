import useBaseUrl from "@docusaurus/useBaseUrl";
import ThemedImage from "@theme/ThemedImage";
import type { ReactNode } from "react";
import { SHOWCASE } from "../../lib/plugin-showcase";
import styles from "./styles.module.css";

/** The home page's picture of a built-in plugin, for its reference page. */
export default function PluginShot({ slug }: { slug: string }): ReactNode {
  const image = useBaseUrl(`/img/plugins/${slug}`);
  return (
    <ThemedImage
      className={styles.shot}
      alt={`${SHOWCASE.find((plugin) => plugin.slug === slug)!.name} in Tiddly`}
      width={1400}
      height={847}
      sources={{ light: `${image}-light.webp`, dark: `${image}-dark.webp` }}
    />
  );
}
