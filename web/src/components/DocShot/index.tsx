import type { ReactNode } from "react";
import ThemedImage from "@theme/ThemedImage";
import useBaseUrl from "@docusaurus/useBaseUrl";

interface DocShotProps {
  /** Path below static/img/docs/, without `-light.webp` or `-dark.webp`. */
  src: string;
  alt: string;
  /** The size of the picture's file, which is twice its size on the page. */
  width: number;
  height: number;
}

/** A screenshot of the app in a docs page, in the page's theme. */
export default function DocShot({ src, alt, width, height }: DocShotProps): ReactNode {
  const image = useBaseUrl(`/img/docs/${src}-`);
  return (
    <p>
      <ThemedImage
        alt={alt}
        width={width / 2}
        height={height / 2}
        style={{ height: "auto" }}
        loading="lazy"
        sources={{ light: `${image}light.webp`, dark: `${image}dark.webp` }}
      />
    </p>
  );
}
