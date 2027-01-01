import type { ReactNode } from "react";
import { GOOGLE_ICON } from "../../../../src/lib/google-icon";
import styles from "./styles.module.css";

/** Google's "G" in its own colours. `onColor` puts it on white, for a coloured button. */
export const GoogleIcon = ({ onColor = false }: { onColor?: boolean }): ReactNode => (
  <svg className={onColor ? `${styles.icon} ${styles.onColor}` : styles.icon} viewBox="0 0 48 48" aria-hidden="true">
    {GOOGLE_ICON.map((part) => (
      <path key={part.fill} {...part} />
    ))}
  </svg>
);
