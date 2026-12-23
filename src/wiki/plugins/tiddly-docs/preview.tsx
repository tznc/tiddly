import { useEffect, useState, type ReactElement } from "react";

import type { DocRequest } from "../../../lib/api";
import { Spinner } from "../components/ui/spinner";

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Live HTML preview of a tiddler as a document, rendered by Weavon. Re-renders
 * `delayMs` after the last change to the request's content. The frame is fully
 * sandboxed: the HTML comes from user content.
 */
export function Preview({
  request,
  error: assemblyError,
  renderHtml,
  delayMs = 400,
}: {
  request: DocRequest | null;
  error?: string | null;
  renderHtml: (request: DocRequest) => Promise<string>;
  delayMs?: number;
}): ReactElement {
  const [html, setHtml] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The widget rebuilds the request on each refresh, so compare by content.
  const key = request ? JSON.stringify(request) : null;

  useEffect(() => {
    if (!request) return;
    let live = true;
    const timer = setTimeout(() => {
      setBusy(true);
      renderHtml(request)
        .then((out) => live && (setHtml(out), setRenderError(null)))
        .catch((e) => live && setRenderError(message(e)))
        .finally(() => live && setBusy(false));
    }, delayMs);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, delayMs, renderHtml]);

  const error = assemblyError ?? renderError;
  return (
    <section className="mt-3 flex flex-col gap-2" aria-label="Live preview">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        Live preview
        {busy && <Spinner />}
      </div>
      {error && <p className="m-0 text-sm text-destructive">{error}</p>}
      <iframe
        aria-label="Document preview"
        sandbox=""
        srcDoc={html ?? ""}
        className="h-[60vh] w-full rounded-md border bg-white"
      />
    </section>
  );
}
