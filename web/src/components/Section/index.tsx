import clsx from "clsx";
import type { ReactNode } from "react";
import styles from "./styles.module.css";

// One homepage section: a screen tall below the navbar, on the paper or surface ground.
// A section that needs more room sets --h (screens tall) in its own class.
export default function Section({
  id,
  className,
  surface = false,
  children,
}: {
  id: string;
  className?: string;
  surface?: boolean;
  children: ReactNode;
}): ReactNode {
  return (
    <section id={id} className={clsx(styles.section, surface && styles.surface, className)}>
      <div className={styles.wrap}>{children}</div>
    </section>
  );
}
