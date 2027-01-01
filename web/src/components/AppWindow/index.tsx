import useBaseUrl from "@docusaurus/useBaseUrl";
import ThemedImage from "@theme/ThemedImage";
import type { ReactNode } from "react";
import "./styles.css";

// The real app, as `npm run hero-shots` in e2e/ takes it.
export default function AppWindow(): ReactNode {
  const image = useBaseUrl("/img/hero/desktop-");
  return (
    <ThemedImage
      className="tw-window"
      alt="The Tiddly window: the Field notes wiki with its sidebar, the open note Reading list, and its properties"
      width={2284}
      height={1302}
      sources={{ light: `${image}light.webp`, dark: `${image}dark.webp` }}
    />
  );
}

// The same wiki at phone size, in a drawn phone with a status bar.
export function PhoneWindow(): ReactNode {
  const image = useBaseUrl("/img/hero/phone-");
  return (
    <div className="tw-phone">
      <div className="tw-status" aria-hidden="true">
        <span>9:41</span>
        <span className="tw-notch" />
        <span>100%</span>
      </div>
      <ThemedImage
        className="tw-phone-screen"
        alt="The Tiddly phone app: the note Reading list from the same Field notes wiki"
        width={780}
        height={1596}
        sources={{ light: `${image}light.webp`, dark: `${image}dark.webp` }}
      />
    </div>
  );
}
