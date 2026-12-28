import { useDoc } from "@docusaurus/plugin-content-docs/client";
import { markdownPath } from "@site/src/lib/markdown-path";
import EditThisPage from "@theme/EditThisPage";
import type { Props } from "@theme/EditMetaRow";
import LastUpdated from "@theme/LastUpdated";
import clsx from "clsx";
import type { ReactNode } from "react";
import styles from "./styles.module.css";

/** The theme's row under each docs page, with a link to the page's Markdown copy. */
export default function EditMetaRow({ className, editUrl, lastUpdatedAt, lastUpdatedBy }: Props): ReactNode {
  const { metadata } = useDoc();
  return (
    <div className={clsx(className, styles.row)}>
      {/* A plain link: the router has no route for the file. */}
      <a className="button button--secondary button--sm" href={markdownPath(metadata.permalink)}>
        View as Markdown
      </a>
      {editUrl && <EditThisPage editUrl={editUrl} />}
      {(lastUpdatedAt || lastUpdatedBy) && (
        <span className={styles.updated}>
          <LastUpdated lastUpdatedAt={lastUpdatedAt} lastUpdatedBy={lastUpdatedBy} />
        </span>
      )}
    </div>
  );
}
